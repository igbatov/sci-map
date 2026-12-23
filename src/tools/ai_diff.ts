import MarkdownIt from "markdown-it";
import { diffArrays } from "diff";

/**
 * Diff between node content and its AI-edited version.
 *
 * Both texts are split into top-level markdown blocks (paragraphs, lists, tables, formulas...),
 * blocks are aligned with each other (one aligned pair = one row in UI),
 * and inside changed blocks the source is compared by "units" -
 * words, spaces and whole inline constructs ($formula$, `code`, links, images, **bold**...).
 * Units are never split, so every change can be marked in the source with invisible
 * characters, rendered by markdown-it as usual and then turned into <span>s.
 * Applying a change is an exact edit of the source.
 *
 * Every row has at most one change (one apply button). A change of a paragraph consists of
 * one or more edits (corrected pieces) that can also be applied one by one.
 */

export type Block = {
  src: string;
  // One-based source lines, inclusive, matching the facts check.
  firstLine: number;
  lastLine: number;
  // text between previous block (or start of document) and this block
  before: string;
  // block that cannot be diffed word by word (formula, code, image...)
  atomic: boolean;
  // item of a top-level list (every item is a separate block with its own apply button)
  listItem: boolean;
};

export type Doc = {
  blocks: Block[];
  // text after the last block
  tail: string;
};

export type RowKind = "equal" | "modified" | "inserted" | "deleted";

export type Explanation = { line: number; text: string };

export type Row = {
  kind: RowKind;
  orig: number | null; // index in AiDiff.orig.blocks
  ai: number | null; // index in AiDiff.ai.blocks
  changeIds: number[];
  explanation?: string;
};

// one corrected piece of text
export type Edit = {
  id: number; // AiDiff.edits[id - 1]
  change: number; // id of the change the edit belongs to
  // positions inside orig/ai block source
  origStart: number;
  origEnd: number;
  aiStart: number;
  aiEnd: number;
  origText: string;
  aiText: string;
  // ranges (relative to edit start) that can be highlighted -
  // structural markdown (list markers, table pipes, line breaks...) is excluded
  origRuns: Array<[number, number]>;
  aiRuns: Array<[number, number]>;
};

// all edits of one row, applied together by the arrow button
export type Change = {
  id: number; // AiDiff.changes[id - 1]
  row: number;
  // the whole block is one edit (atomic, inserted or deleted block)
  block: boolean;
  edits: number[];
};

export type AiDiff = {
  orig: Doc;
  ai: Doc;
  rows: Row[];
  changes: Change[];
  edits: Edit[];
};

// applied edits by edit id
export type Applied = Record<number, boolean>;

export type ChangeState = "none" | "partial" | "all";

type Unit = {
  t: string;
  s: number;
  e: number;
  // structural unit: must never be wrapped by highlight markers
  st: boolean;
};

const ATOMIC_TYPES = new Set([
  "fence",
  "code_block",
  "math_block",
  "html_block",
  "hr"
]);
// paragraph that consists only of images and/or video embeds
const MEDIA_ONLY = /^(?:\s*(?:!\[[^\]]*\]\([^)]*\)|@\[[^\]]*\]\([^)]*\)))+\s*$/;

// markdown syntax at line start: indentation, quotes, list markers, heading marks
const LINE_PREFIX = /^(?:[ \t]*(?:>[ \t]?|[-*+](?=[ \t])[ \t]*|\d+[.)](?=[ \t])[ \t]*|#{1,6}(?=[ \t]|$)[ \t]*))*[ \t]*/;
// lines that are pure syntax: table separator, setext heading underline, container fence
const STRUCT_LINE = /^[ \t]*(?:\|?[ \t]*:?-{2,}:?[ \t]*(?:\|[ \t]*:?-{2,}:?[ \t]*)*\|?|=+|-+|:::.*)[ \t]*$/;
// inline constructs that are diffed as a whole
const INLINE_UNITS = [
  /^\$\$[^$\n]+\$\$/, // $$formula$$ inside a line
  /^\$[^$\n]+\$/, // $formula$
  /^(`+)[^\n]*?\1/, // `code`
  /^!\[[^\]\n]*\]\([^)\n]*\)/, // ![image](src)
  /^@\[[^\]\n]*\]\([^)\n]*\)/, // @[youtube](url)
  /^\[[^\]\n]*\]\([^)\n]*\)/, // [link](url)
  /^\[[^\]\n]*\]\{[^}\n]*\}/, // [tooltip]{note}
  /^\*\*(?![\s*])[^*\n]*?\*\*/, // **bold**
  /^__(?![\s_])[^_\n]*?__/, // __bold__
  /^\*(?![\s*])[^*\n]*?\*/, // *italic*
  /^<[^>\n]+>/, // inline html
  /^\\./ // escaped char
];
const WORD = /^[^\s$`![*_<@|\\]+/;
const SPACE = /^[ \t]+/;

// Markers inserted into source before rendering (Unicode private use area)
const OPEN = "";
const CLOSE = "";
const CLOSE_LAST = ""; // closes the last highlighted run of a change
const ID_BASE = 0xe100;

export function normalize(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}

/**
 * splitBlocks splits markdown text into top-level blocks keeping the text between them,
 * so that joining before+src of all blocks plus tail gives the original text.
 * Items of top-level lists are separate blocks (nested lists stay inside their item).
 */
export function splitBlocks(md: MarkdownIt, text: string): Doc {
  const tokens = md.parse(text, {});
  const lineStarts = [0];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "\n") {
      lineStarts.push(i + 1);
    }
  }
  const blocks: Block[] = [];
  let prevEnd = 0;
  for (const token of tokens) {
    if (!token.map || token.nesting === -1) {
      continue;
    }
    const isList =
      token.type === "bullet_list_open" || token.type === "ordered_list_open";
    const listItem = token.type === "list_item_open" && token.level === 1;
    if ((token.level !== 0 || isList) && !listItem) {
      continue;
    }
    const [firstLine, lastLine] = token.map;
    const start = lineStarts[firstLine];
    let end =
      lastLine < lineStarts.length ? lineStarts[lastLine] - 1 : text.length;
    if (start < prevEnd) {
      continue;
    }
    // blank lines after a list item belong to the text between blocks
    while (end > start && /\s/.test(text[end - 1])) {
      end--;
    }
    const src = text.slice(start, end);
    blocks.push({
      src,
      firstLine: firstLine + 1,
      lastLine,
      before: text.slice(prevEnd, start),
      atomic:
        ATOMIC_TYPES.has(token.type) ||
        (token.type === "paragraph_open" && MEDIA_ONLY.test(src)),
      listItem
    });
    prevEnd = end;
  }
  return { blocks, tail: text.slice(prevEnd) };
}

/**
 * tokenize splits block source into units
 */
export function tokenize(src: string): Unit[] {
  const units: Unit[] = [];
  const lines = src.split("\n");
  let pos = 0;
  lines.forEach((line, idx) => {
    if (idx > 0) {
      units.push({ t: "\n", s: pos - 1, e: pos, st: true });
    }
    if (STRUCT_LINE.test(line)) {
      if (line.length) {
        units.push({ t: line, s: pos, e: pos + line.length, st: true });
      }
      pos += line.length + 1;
      return;
    }
    let i = 0;
    const prefix = (LINE_PREFIX.exec(line) as RegExpExecArray)[0];
    if (prefix.length) {
      units.push({ t: prefix, s: pos, e: pos + prefix.length, st: true });
      i = prefix.length;
    }
    while (i < line.length) {
      const rest = line.slice(i);
      let len = 0;
      let st = false;
      if (rest[0] === "|") {
        len = 1;
        st = true;
      } else {
        for (const re of INLINE_UNITS) {
          const m = re.exec(rest);
          if (m) {
            len = m[0].length;
            break;
          }
        }
        if (!len) {
          const m = SPACE.exec(rest) || WORD.exec(rest);
          len = m ? m[0].length : 1;
        }
      }
      units.push({
        t: rest.slice(0, len),
        s: pos + i,
        e: pos + i + len,
        st
      });
      i += len;
    }
    pos += line.length + 1;
  });
  return units;
}

function runsOf(units: Unit[], from: number, to: number, base: number) {
  const runs: Array<[number, number]> = [];
  let cur: [number, number] | null = null;
  for (let i = from; i < to; i++) {
    const u = units[i];
    if (u.st) {
      cur = null;
      continue;
    }
    if (cur) {
      cur[1] = u.e - base;
    } else {
      cur = [u.s - base, u.e - base];
      runs.push(cur);
    }
  }
  // nothing to highlight - mark the place with an empty run
  return runs.length ? runs : [[0, 0] as [number, number]];
}

type Group = { a0: number; a1: number; b0: number; b1: number };

type EditData = Omit<Edit, "id" | "change">;

/**
 * diffInline compares two non-atomic blocks unit by unit
 */
function diffInline(orig: string, ai: string): EditData[] {
  const a = tokenize(orig);
  const b = tokenize(ai);
  const parts = diffArrays(
    a.map(u => u.t),
    b.map(u => u.t)
  );

  let groups: Group[] = [];
  let cur: Group | null = null;
  let ia = 0;
  let ib = 0;
  for (const part of parts) {
    const n = part.count !== undefined ? part.count : part.value.length;
    if (!part.added && !part.removed) {
      if (cur) {
        groups.push(cur);
        cur = null;
      }
      ia += n;
      ib += n;
      continue;
    }
    if (!cur) {
      cur = { a0: ia, a1: ia, b0: ib, b1: ib };
    }
    if (part.removed) {
      ia += n;
      cur.a1 = ia;
    } else {
      ib += n;
      cur.b1 = ib;
    }
  }
  if (cur) {
    groups.push(cur);
  }

  // merge changes divided only by whitespace or a very short word
  const merged: Group[] = [];
  for (const g of groups) {
    const prev = merged[merged.length - 1];
    if (prev) {
      const gap = a.slice(prev.a1, g.a0);
      const gapText = gap.map(u => u.t).join("");
      if (gapText.trim().length <= 2 && !gapText.includes("\n")) {
        prev.a1 = g.a1;
        prev.b1 = g.b1;
        continue;
      }
    }
    merged.push({ ...g });
  }
  groups = merged;

  // units equal on both sides are not part of a change
  for (const g of groups) {
    while (g.a0 < g.a1 && g.b0 < g.b1 && a[g.a0].t === b[g.b0].t) {
      g.a0++;
      g.b0++;
    }
    while (g.a0 < g.a1 && g.b0 < g.b1 && a[g.a1 - 1].t === b[g.b1 - 1].t) {
      g.a1--;
      g.b1--;
    }
  }

  const text = (units: Unit[], from: number, to: number) =>
    units
      .slice(from, to)
      .map(u => u.t)
      .join("");
  const startOf = (units: Unit[], from: number, src: string) =>
    from < units.length ? units[from].s : src.length;

  const edits: EditData[] = [];
  for (const g of groups) {
    const origText = text(a, g.a0, g.a1);
    const aiText = text(b, g.b0, g.b1);
    // whitespace-only changes are ignored
    if (!origText.trim() && !aiText.trim()) {
      continue;
    }
    const origStart = startOf(a, g.a0, orig);
    const aiStart = startOf(b, g.b0, ai);
    edits.push({
      origStart,
      origEnd: origStart + origText.length,
      aiStart,
      aiEnd: aiStart + aiText.length,
      origText,
      aiText,
      origRuns: runsOf(a, g.a0, g.a1, origStart),
      aiRuns: runsOf(b, g.b0, g.b1, aiStart)
    });
  }
  return edits;
}

/**
 * computeAiDiff aligns blocks of original and AI texts and finds changes in them
 */
export function computeAiDiff(
  md: MarkdownIt,
  origText: string,
  aiText: string,
  explanations: Explanation[] = []
): AiDiff {
  const orig = splitBlocks(md, origText);
  const ai = splitBlocks(md, aiText);
  const rows: Row[] = [];
  const changes: Change[] = [];
  const edits: Edit[] = [];
  const byLine = new Map<number, string[]>();
  for (const { line, text } of explanations) {
    const reasons = byLine.get(line) || [];
    reasons.push(text);
    byLine.set(line, reasons);
  }

  const blockEdit = (o: Block | null, x: Block | null): EditData => ({
    origStart: 0,
    origEnd: o ? o.src.length : 0,
    aiStart: 0,
    aiEnd: x ? x.src.length : 0,
    origText: o ? o.src : "",
    aiText: x ? x.src : "",
    origRuns: [],
    aiRuns: []
  });

  const addRow = (kind: RowKind, oi: number | null, ai_: number | null) => {
    const rowIdx = rows.length;
    const o = oi === null ? null : orig.blocks[oi];
    const x = ai_ === null ? null : ai.blocks[ai_];
    let rowEdits: EditData[] = [];
    let block = true;
    if (kind === "modified" && o && x) {
      block = o.atomic || x.atomic;
      rowEdits = block ? [blockEdit(o, x)] : diffInline(o.src, x.src);
      if (!rowEdits.length) {
        kind = "equal";
      }
    } else if (kind === "inserted" || kind === "deleted") {
      rowEdits = [blockEdit(o, x)];
    }
    const changeIds: number[] = [];
    if (rowEdits.length) {
      const id = changes.length + 1;
      const editIds = rowEdits.map(e => {
        edits.push({ ...e, id: edits.length + 1, change: id });
        return edits.length;
      });
      changes.push({ id, row: rowIdx, block, edits: editIds });
      changeIds.push(id);
    }
    const row: Row = { kind, orig: oi, ai: ai_, changeIds };
    const source = o || x;
    if (source && changeIds.length && byLine.size) {
      const reasons = new Set<string>();
      for (let line = source.firstLine; line <= source.lastLine; line++) {
        byLine.get(line)?.forEach(text => reasons.add(text));
      }
      if (reasons.size) row.explanation = Array.from(reasons).join("\n\n");
    }
    rows.push(row);
  };

  // Facts replacements preserve line numbers. Align by source line so that
  // matching text in another paragraph can't shift an explanation.
  const key = (b: Block) =>
    byLine.size ? String(b.firstLine) : normalize(b.src);
  const parts = diffArrays(orig.blocks.map(key), ai.blocks.map(key));
  let io = 0;
  let ia = 0;
  let removed: number[] = [];
  let added: number[] = [];
  const flush = () => {
    const pairs = Math.min(removed.length, added.length);
    for (let k = 0; k < pairs; k++) {
      addRow("modified", removed[k], added[k]);
    }
    removed.slice(pairs).forEach(oi => addRow("deleted", oi, null));
    added.slice(pairs).forEach(ai_ => addRow("inserted", null, ai_));
    removed = [];
    added = [];
  };
  for (const part of parts) {
    const n = part.count !== undefined ? part.count : part.value.length;
    if (part.removed) {
      for (let k = 0; k < n; k++) removed.push(io++);
    } else if (part.added) {
      for (let k = 0; k < n; k++) added.push(ia++);
    } else {
      flush();
      for (let k = 0; k < n; k++) {
        const changed =
          byLine.size &&
          normalize(orig.blocks[io].src) !== normalize(ai.blocks[ia].src);
        addRow(changed ? "modified" : "equal", io++, ia++);
      }
    }
  }
  flush();

  return { orig, ai, rows, changes, edits };
}

export function changeEdits(diff: AiDiff, changeID: number): Edit[] {
  return diff.changes[changeID - 1].edits.map(id => diff.edits[id - 1]);
}

function rowEdits(diff: AiDiff, row: Row): Edit[] {
  return row.changeIds.reduce<Edit[]>(
    (acc, id) => acc.concat(changeEdits(diff, id)),
    []
  );
}

function isBlockRow(diff: AiDiff, row: Row): boolean {
  return row.changeIds.length > 0 && diff.changes[row.changeIds[0] - 1].block;
}

/**
 * changeState tells whether none, some or all edits of a change are applied
 */
export function changeState(
  diff: AiDiff,
  applied: Applied,
  changeID: number
): ChangeState {
  const edits = changeEdits(diff, changeID);
  const n = edits.filter(e => applied[e.id]).length;
  return n === 0 ? "none" : n === edits.length ? "all" : "partial";
}

/**
 * toggleChange applies all edits of a change, or reverts them if all are applied
 */
export function toggleChange(
  diff: AiDiff,
  applied: Applied,
  changeID: number
): Applied {
  const on = changeState(diff, applied, changeID) !== "all";
  const res = { ...applied };
  changeEdits(diff, changeID).forEach(e => (res[e.id] = on));
  return res;
}

export function applyAllEdits(diff: AiDiff): Applied {
  const res: Applied = {};
  diff.edits.forEach(e => (res[e.id] = true));
  return res;
}

/**
 * applyChanges returns original text with applied changes
 */
export function applyChanges(diff: AiDiff, applied: Applied): string {
  let out = "";
  for (const row of diff.rows) {
    const o = row.orig === null ? null : diff.orig.blocks[row.orig];
    const x = row.ai === null ? null : diff.ai.blocks[row.ai];
    const edits = rowEdits(diff, row);
    if (row.kind === "equal" && o) {
      out += o.before + o.src;
    } else if (row.kind === "modified" && o && x) {
      if (isBlockRow(diff, row)) {
        out += o.before + (applied[edits[0].id] ? x.src : o.src);
      } else {
        let pos = 0;
        out += o.before;
        for (const e of edits) {
          out += o.src.slice(pos, e.origStart);
          out += applied[e.id] ? e.aiText : e.origText;
          pos = e.origEnd;
        }
        out += o.src.slice(pos);
      }
    } else if (row.kind === "inserted" && x && applied[edits[0].id]) {
      out += x.before + x.src;
    } else if (row.kind === "deleted" && o && !applied[edits[0].id]) {
      out += o.before + o.src;
    }
  }
  return out + diff.orig.tail;
}

// id - edit id, last - last highlighted run of the change (number badge goes after it)
type Mark = { s: number; e: number; id: number; last: boolean };

function idChar(id: number): string {
  return String.fromCharCode(ID_BASE + id);
}

function insertMarks(src: string, marks: Mark[]): string {
  const adjusted = marks.map(m => {
    // empty mark at line start would break list/heading syntax - move it after line prefix
    if (m.s === m.e && (m.s === 0 || src[m.s - 1] === "\n")) {
      const lineEnd = src.indexOf("\n", m.s);
      const line = src.slice(m.s, lineEnd === -1 ? src.length : lineEnd);
      const shift = (LINE_PREFIX.exec(line) as RegExpExecArray)[0].length;
      return { ...m, s: m.s + shift, e: m.e + shift };
    }
    return m;
  });
  adjusted.sort((m1, m2) => m2.s - m1.s || m2.e - m1.e);
  let out = src;
  for (const m of adjusted) {
    out =
      out.slice(0, m.s) +
      OPEN +
      idChar(m.id) +
      out.slice(m.s, m.e) +
      (m.last ? CLOSE_LAST : CLOSE) +
      idChar(m.id) +
      out.slice(m.e);
  }
  return out;
}

// attributes of a highlighted edit: change id (hover, button position), edit id (click)
function editAttrs(diff: AiDiff, editID: number, applied: Applied): string {
  const title = applied[editID]
    ? "Click to undo this edit"
    : "Click to apply this edit";
  const change = diff.edits[editID - 1].change;
  return `data-cid="${change}" data-eid="${editID}" title="${title}"`;
}

function marksToHtml(
  html: string,
  diff: AiDiff,
  applied: Applied,
  cls: (editID: number) => string
): string {
  const idOf = (c: string) => c.charCodeAt(0) - ID_BASE;
  return html
    .replace(/([-])/g, (_, c: string) => {
      const id = idOf(c);
      return `<span class="ai-chg ${cls(id)}" ${editAttrs(diff, id, applied)}>`;
    })
    .replace(/[-]/g, "</span>")
    .replace(
      /([-])/g,
      (_, c: string) =>
        `</span><sup class="ai-num">${diff.edits[idOf(c) - 1].change}</sup>`
    )
    .replace(
      /<span class="ai-chg ([^"]*)"([^>]*)><\/span>/g,
      '<span class="ai-chg $1 ai-empty"$2></span>'
    );
}

function wrapBlock(
  diff: AiDiff,
  editID: number,
  applied: Applied,
  cls: string,
  inner: string
): string {
  const change = diff.edits[editID - 1].change;
  return `<div class="ai-chg ai-block ${cls}" ${editAttrs(
    diff,
    editID,
    applied
  )}>${inner}<sup class="ai-num">${change}</sup></div>`;
}

function placeholder(
  diff: AiDiff,
  editID: number,
  applied: Applied,
  cls: string,
  text: string
): string {
  return wrapBlock(
    diff,
    editID,
    applied,
    `${cls} ai-placeholder`,
    `<p>${text}</p>`
  );
}

export type RenderedRow = {
  left: string;
  right: string;
  changeIds: number[];
  listItem: boolean;
  explanation?: string;
};

/**
 * createRowRenderer returns function that renders one row of the diff to html for both sides.
 * Left side is the node content as it will be saved (pending changes are shown as original text,
 * applied - as AI text), right side is AI version.
 */
export function createRowRenderer(md: MarkdownIt, diff: AiDiff) {
  // collect link references of the whole documents, so blocks rendered alone can use them
  const envOrig = {};
  const envAI = {};
  md.parse(
    diff.orig.blocks.map(b => b.before + b.src).join("") + diff.orig.tail,
    envOrig
  );
  md.parse(
    diff.ai.blocks.map(b => b.before + b.src).join("") + diff.ai.tail,
    envAI
  );

  return (rowIdx: number, applied: Applied): RenderedRow => {
    const row = diff.rows[rowIdx];
    const o = row.orig === null ? null : diff.orig.blocks[row.orig];
    const x = row.ai === null ? null : diff.ai.blocks[row.ai];
    const edits = rowEdits(diff, row);
    const leftCls = (id: number) => (applied[id] ? "ai-applied" : "ai-orig");
    const rightCls = (id: number) =>
      applied[id] ? "ai-new ai-new-applied" : "ai-new";
    const block = (
      id: number,
      cls: string,
      src: string,
      env: Record<string, unknown>
    ) => wrapBlock(diff, id, applied, cls, md.render(src, env));
    const hole = (id: number, cls: string, text: string) =>
      placeholder(diff, id, applied, cls, text);
    let left = "";
    let right = "";

    if (row.kind === "equal") {
      left = o ? md.render(o.src, envOrig) : "";
      right = x ? md.render(x.src, envAI) : left;
    } else if (row.kind === "inserted" && x) {
      const id = edits[0].id;
      left = applied[id]
        ? block(id, leftCls(id), x.src, envAI)
        : hole(
            id,
            leftCls(id),
            x.listItem ? "AI adds a list item here" : "AI adds a paragraph here"
          );
      right = block(id, rightCls(id), x.src, envAI);
    } else if (row.kind === "deleted" && o) {
      const id = edits[0].id;
      left = applied[id]
        ? hole(
            id,
            leftCls(id),
            o.listItem ? "List item removed" : "Paragraph removed"
          )
        : block(id, leftCls(id), o.src, envOrig);
      right = hole(
        id,
        rightCls(id),
        o.listItem ? "AI removes this list item" : "AI removes this paragraph"
      );
    } else if (row.kind === "modified" && o && x) {
      if (isBlockRow(diff, row)) {
        const id = edits[0].id;
        left = applied[id]
          ? block(id, leftCls(id), x.src, envAI)
          : block(id, leftCls(id), o.src, envOrig);
        right = block(id, rightCls(id), x.src, envAI);
      } else {
        // left: original block with applied edits substituted
        let src = "";
        let pos = 0;
        const leftMarks: Mark[] = [];
        edits.forEach((e, ei) => {
          src += o.src.slice(pos, e.origStart);
          const runs = applied[e.id] ? e.aiRuns : e.origRuns;
          runs.forEach(([rs, re], i) =>
            leftMarks.push({
              s: src.length + rs,
              e: src.length + re,
              id: e.id,
              last: ei === edits.length - 1 && i === runs.length - 1
            })
          );
          src += applied[e.id] ? e.aiText : e.origText;
          pos = e.origEnd;
        });
        src += o.src.slice(pos);
        left = marksToHtml(
          md.render(insertMarks(src, leftMarks), envOrig),
          diff,
          applied,
          leftCls
        );

        const rightMarks: Mark[] = [];
        edits.forEach((e, ei) =>
          e.aiRuns.forEach(([rs, re], i) =>
            rightMarks.push({
              s: e.aiStart + rs,
              e: e.aiStart + re,
              id: e.id,
              last: ei === edits.length - 1 && i === e.aiRuns.length - 1
            })
          )
        );
        right = marksToHtml(
          md.render(insertMarks(x.src, rightMarks), envAI),
          diff,
          applied,
          rightCls
        );
      }
    }

    return {
      left,
      right,
      changeIds: row.changeIds,
      explanation: row.explanation,
      listItem: !!((o && o.listItem) || (x && x.listItem))
    };
  };
}
