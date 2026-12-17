// Wrapped lines of list items and indented lines in notes hang under their text.

import { describe, expect, it } from "vitest";
import { EditorView } from "@codemirror/view";
import { createState } from "./editor";

Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect = () => new DOMRect();

function hangs(doc: string): (string | null)[] {
  const view = new EditorView({ state: createState(doc, { onChange() {}, onCursor() {} }), parent: document.body });
  const out = [...view.contentDOM.querySelectorAll(".cm-line")].map((l) => (l as HTMLElement).style.paddingLeft || null);
  view.destroy();
  return out;
}

describe("hanging indents in notes", () => {
  it("line wrapped text up under list items and tab indentation", () => {
    expect(hangs("1. one\n\t2. two\n- three\n\t- [ ] four\n\t\tfive\nplain")).toEqual(["24px", "48px", "24px", "48px", "48px", null]);
  });

  it("leave space-indented lines, quotes and code blocks alone", () => {
    expect(hangs("    spaced\n> quote\n```\n\tcode\n```")).toEqual([null, null, null, null, null]);
  });
});

describe("guides on continuation lines", () => {
  it("draw none for the level that only lines text up under its item", () => {
    const view = new EditorView({ state: createState("1. item\n\tmore of it\n\t- nested\n\t\tmore of nested", { onChange() {}, onCursor() {} }), parent: document.body });
    const stripes = [...view.contentDOM.querySelectorAll(".cm-line")].map((l) => ((l as HTMLElement).style.backgroundImage.match(/linear-gradient/g) ?? []).length);
    view.destroy();
    expect(stripes).toEqual([0, 0, 1, 1]);
  });
});
