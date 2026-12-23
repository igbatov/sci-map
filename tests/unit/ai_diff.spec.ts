/**
 * @jest-environment jsdom
 */
import {
  applyAllEdits,
  applyChanges,
  changeEdits,
  changeState,
  toggleChange,
  computeAiDiff,
  createRowRenderer,
  normalize,
  splitBlocks,
  AiDiff,
  Applied
} from "@/tools/ai_diff";
import { createMarkdown } from "@/tools/markdown";

const md = createMarkdown();

function all(diff: AiDiff): Applied {
  return applyAllEdits(diff);
}

// every highlight span must be a well-formed element and every change must be visible on both sides
function checkRendered(diff: AiDiff, applied: Applied) {
  const render = createRowRenderer(md, diff);
  diff.rows.forEach((row, i) => {
    const r = render(i, applied);
    for (const html of [r.left, r.right]) {
      expect(html).not.toMatch(/[-]/);
      const doc = new DOMParser().parseFromString(
        `<div id="root">${html}</div>`,
        "text/html"
      );
      const root = doc.getElementById("root") as HTMLElement;
      for (const id of row.changeIds) {
        expect(root.querySelector(`[data-cid="${id}"]`)).not.toBeNull();
      }
    }
  });
}

// texts of highlighted pieces of a change
function pieces(diff: AiDiff, changeID: number) {
  const edits = changeEdits(diff, changeID);
  return {
    orig: edits.flatMap(e =>
      e.origRuns.map(([s, x]) => e.origText.slice(s, x))
    ),
    ai: edits.flatMap(e => e.aiRuns.map(([s, x]) => e.aiText.slice(s, x)))
  };
}

function check(orig: string, ai: string): AiDiff {
  const diff = computeAiDiff(md, orig, ai);
  expect(applyChanges(diff, {})).toEqual(orig);
  expect(normalize(applyChanges(diff, all(diff)))).toEqual(normalize(ai));
  checkRendered(diff, {});
  checkRendered(diff, all(diff));
  return diff;
}

describe("facts explanations", () => {
  it("groups reasons by Markdown row, including multiline paragraphs and list items", () => {
    const base = "# Title\n\nFirst line\nsecond line\n\n- Item\n- Item";
    const ai = "# Title\n\nUpdated line\nanother line\n\n- Item\n- Corrected";
    const diff = computeAiDiff(md, base, ai, [
      { line: 3, text: "First reason" },
      { line: 4, text: "Second reason" },
      { line: 7, text: "List reason" }
    ]);
    const render = createRowRenderer(md, diff);
    for (const applied of [{}, all(diff)]) {
      expect(diff.rows.map((_, i) => render(i, applied).explanation)).toEqual([
        undefined,
        "First reason\n\nSecond reason",
        undefined,
        "List reason"
      ]);
    }
    expect(applyChanges(diff, all(diff))).toBe(ai);
  });

  it("keeps swapped facts attached to their original paragraphs", () => {
    const diff = computeAiDiff(md, "A\n\nB", "B\n\nA", [
      { line: 1, text: "Should be B" },
      { line: 3, text: "Should be A" }
    ]);
    expect(diff.rows.map(row => row.explanation)).toEqual([
      "Should be B",
      "Should be A"
    ]);
  });
});

describe("splitBlocks", () => {
  it("keeps text between blocks", () => {
    const text = "# Title\npara one\n\n$$\nx^2\n$$\n\n- a\n- b\n";
    const doc = splitBlocks(md, text);
    expect(doc.blocks.map(b => b.src)).toEqual([
      "# Title",
      "para one",
      "$$\nx^2\n$$",
      "- a",
      "- b"
    ]);
    expect(doc.blocks.map(b => b.listItem)).toEqual([
      false,
      false,
      false,
      true,
      true
    ]);
    expect(doc.blocks[2].atomic).toBe(true);
    expect(doc.blocks.map(b => b.before + b.src).join("") + doc.tail).toEqual(
      text
    );
  });

  it("splits lists into top-level items", () => {
    const text =
      "Intro\n\n1. one\n   - nested a\n   - nested b\n2. two\n\n- loose a\n\n- loose b\n\nEnd";
    const doc = splitBlocks(md, text);
    expect(doc.blocks.map(b => b.src)).toEqual([
      "Intro",
      "1. one\n   - nested a\n   - nested b",
      "2. two",
      "- loose a",
      "- loose b",
      "End"
    ]);
    expect(doc.blocks.map(b => b.before + b.src).join("") + doc.tail).toEqual(
      text
    );
  });

  it("treats image-only paragraph as atomic", () => {
    const doc = splitBlocks(md, "![](https://x.org/a.png =350x)\n\ntext");
    expect(doc.blocks[0].atomic).toBe(true);
    expect(doc.blocks[1].atomic).toBe(false);
  });
});

describe("computeAiDiff", () => {
  it("makes one change per paragraph made of separate edits", () => {
    const diff = check(
      "They produces most of the ATP in cells.\n\nSecond paragraph.",
      "They produce most of the adenosine triphosphate (ATP) in cells.\n\nSecond paragraph."
    );
    expect(diff.rows.map(r => r.kind)).toEqual(["modified", "equal"]);
    expect(diff.changes.length).toEqual(1);
    expect(diff.edits.map(e => [e.origText, e.aiText, e.change])).toEqual([
      ["produces", "produce", 1],
      ["ATP", "adenosine triphosphate (ATP)", 1]
    ]);
    expect(pieces(diff, 1)).toEqual({
      orig: ["produces", "ATP"],
      ai: ["produce", "adenosine triphosphate (ATP)"]
    });
  });

  it("applies whole paragraphs with the arrow", () => {
    const diff = check(
      "They produces most of the ATP in cells.\n\nIt was discoverd in 1857.",
      "They produce most of the adenosine triphosphate (ATP) in cells.\n\nIt was discovered in 1857."
    );
    expect(diff.changes.length).toEqual(2);
    const first = toggleChange(diff, {}, 1);
    expect(applyChanges(diff, first)).toEqual(
      "They produce most of the adenosine triphosphate (ATP) in cells.\n\nIt was discoverd in 1857."
    );
    expect(applyChanges(diff, toggleChange(diff, {}, 2))).toEqual(
      "They produces most of the ATP in cells.\n\nIt was discovered in 1857."
    );
    // second press reverts the paragraph
    expect(applyChanges(diff, toggleChange(diff, first, 1))).toEqual(
      "They produces most of the ATP in cells.\n\nIt was discoverd in 1857."
    );
  });

  it("applies and reverts single edits", () => {
    const diff = check(
      "They produces most of the ATP in cells.",
      "They produce most of the adenosine triphosphate (ATP) in cells."
    );
    expect(changeState(diff, {}, 1)).toEqual("none");
    expect(applyChanges(diff, { 2: true })).toEqual(
      "They produces most of the adenosine triphosphate (ATP) in cells."
    );
    expect(changeState(diff, { 2: true }, 1)).toEqual("partial");
    expect(changeState(diff, { 1: true, 2: true }, 1)).toEqual("all");
    // arrow on a partly applied paragraph applies the rest
    expect(toggleChange(diff, { 2: true }, 1)).toEqual({ 1: true, 2: true });
    // every edit is clickable on both sides and says what a click does
    const render = createRowRenderer(md, diff);
    const r = render(0, { 2: true });
    const doc = new DOMParser().parseFromString(
      `<div>${r.left}</div><div>${r.right}</div>`,
      "text/html"
    );
    const titles = Array.from(doc.querySelectorAll("[data-eid]")).map(el => [
      el.getAttribute("data-eid"),
      el.getAttribute("data-cid"),
      el.getAttribute("title")
    ]);
    expect(titles).toEqual([
      ["1", "1", "Click to apply this edit"],
      ["2", "1", "Click to undo this edit"],
      ["1", "1", "Click to apply this edit"],
      ["2", "1", "Click to undo this edit"]
    ]);
  });

  it("aligns inserted and deleted paragraphs", () => {
    const diff = check(
      "First.\n\nWrong sentence that must go away completely.\n\nLast.",
      "First.\n\nLast.\n\nA new paragraph added by AI."
    );
    expect(diff.rows.map(r => r.kind)).toEqual([
      "equal",
      "deleted",
      "equal",
      "inserted"
    ]);
  });

  it("treats inline formula as one unit", () => {
    const diff = check(
      "Energy is $\\Delta G = nF\\Delta E$ here.",
      "Energy is $\\Delta G = -nF\\Delta E$ here."
    );
    expect(diff.changes.length).toEqual(1);
    expect(diff.edits[0].origText).toEqual("$\\Delta G = nF\\Delta E$");
  });

  it("treats display formula block as one change", () => {
    const diff = check(
      "Text.\n\n$$\n\\Delta G = nF\\Delta E\n$$",
      "Text.\n\n$$\n\\Delta G = -nF\\Delta E\n$$"
    );
    expect(diff.changes.length).toEqual(1);
    expect(diff.changes[0].block).toBe(true);
  });

  it("keeps links, images and bold phrases whole", () => {
    const diff = check(
      "See [old link](https://a.org) and **very bold** and ![](https://x.org/a.png).",
      "See [new link](https://a.org) and **really bold** and ![](https://x.org/b.png)."
    );
    expect(pieces(diff, 1).orig).toEqual([
      "[old link](https://a.org)",
      "**very bold**",
      "![](https://x.org/a.png)"
    ]);
  });

  it("gives every list item its own change and keeps tables whole", () => {
    const diff = check(
      "- first item\n- secnd item\n- old item\n\n| a | b |\n|---|---|\n| one | too |",
      "- frist item\n- second item\n- third item\n\n| a | b |\n|---|---|\n| one | two |"
    );
    expect(diff.rows.map(r => [r.kind, r.changeIds.length])).toEqual([
      ["modified", 1],
      ["modified", 1],
      ["modified", 1],
      ["modified", 1]
    ]);
    const render = createRowRenderer(md, diff);
    [0, 1, 2].forEach(i => {
      const r = render(i, {});
      expect(r.listItem).toBe(true);
      expect(r.left).toContain("<li>");
      expect(r.right).toContain("<li>");
    });
    const table = render(3, {});
    expect(table.listItem).toBe(false);
    expect(table.left).toContain("<table>");
    expect(table.right).toContain("<table>");
    // apply only the second item
    expect(applyChanges(diff, { 2: true })).toEqual(
      "- first item\n- second item\n- old item\n\n| a | b |\n|---|---|\n| one | too |"
    );
  });

  it("adds and removes single list items", () => {
    const diff = check(
      "- outer membrane\n- inner membrane\n- wrong item\n\nEnd.",
      "- outer membrane\n- inner membrane\n- matrix\n- cristae\n\nEnd."
    );
    const kinds = diff.rows.map(r => r.kind);
    expect(kinds.filter(k => k !== "equal").length).toEqual(2);
    const render = createRowRenderer(md, diff);
    const inserted = diff.rows.findIndex(r => r.kind === "inserted");
    expect(render(inserted, {}).left).toContain("AI adds a list item here");
    expect(applyChanges(diff, applyAllEdits(diff))).toEqual(
      "- outer membrane\n- inner membrane\n- matrix\n- cristae\n\nEnd."
    );
    expect(applyChanges(diff, {})).toEqual(
      "- outer membrane\n- inner membrane\n- wrong item\n\nEnd."
    );
  });

  it("ignores whitespace-only changes", () => {
    const diff = computeAiDiff(
      md,
      "One  two.\n\n\nThree.",
      "One two.\n\nThree."
    );
    expect(diff.changes.length).toEqual(0);
  });
});
