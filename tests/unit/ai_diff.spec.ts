/**
 * @jest-environment jsdom
 */
import {
  applyChanges,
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
  const applied: Applied = {};
  diff.changes.forEach(c => (applied[c.id] = true));
  return applied;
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

function check(orig: string, ai: string): AiDiff {
  const diff = computeAiDiff(md, orig, ai);
  expect(applyChanges(diff, {})).toEqual(orig);
  expect(normalize(applyChanges(diff, all(diff)))).toEqual(normalize(ai));
  checkRendered(diff, {});
  checkRendered(diff, all(diff));
  return diff;
}

describe("splitBlocks", () => {
  it("keeps text between blocks", () => {
    const text = "# Title\npara one\n\n$$\nx^2\n$$\n\n- a\n- b\n";
    const doc = splitBlocks(md, text);
    expect(doc.blocks.map(b => b.src)).toEqual([
      "# Title",
      "para one",
      "$$\nx^2\n$$",
      "- a\n- b"
    ]);
    expect(doc.blocks[2].atomic).toBe(true);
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
  it("finds word changes inside a paragraph", () => {
    const diff = check(
      "They produces most of the ATP in cells.\n\nSecond paragraph.",
      "They produce most of the adenosine triphosphate (ATP) in cells.\n\nSecond paragraph."
    );
    expect(diff.rows.map(r => r.kind)).toEqual(["modified", "equal"]);
    expect(diff.changes.map(c => [c.origText, c.aiText])).toEqual([
      ["produces", "produce"],
      ["ATP", "adenosine triphosphate (ATP)"]
    ]);
  });

  it("applies only chosen changes", () => {
    const diff = check(
      "They produces most of the ATP in cells.",
      "They produce most of the adenosine triphosphate (ATP) in cells."
    );
    expect(applyChanges(diff, { 2: true })).toEqual(
      "They produces most of the adenosine triphosphate (ATP) in cells."
    );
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
    expect(diff.changes[0].origText).toEqual("$\\Delta G = nF\\Delta E$");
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
    expect(diff.changes.map(c => c.origText)).toEqual([
      "[old link](https://a.org)",
      "**very bold**",
      "![](https://x.org/a.png)"
    ]);
  });

  it("does not break lists and tables", () => {
    const diff = check(
      "- first item\n- secnd item\n\n| a | b |\n|---|---|\n| one | too |",
      "- first item\n- second item\n- third item\n\n| a | b |\n|---|---|\n| one | two |"
    );
    const render = createRowRenderer(md, diff);
    const list = render(0, {});
    expect(list.left).toContain("<li>");
    expect(list.right.match(/<li>/g)!.length).toEqual(3);
    const table = render(1, {});
    expect(table.left).toContain("<table>");
    expect(table.right).toContain("<table>");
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
