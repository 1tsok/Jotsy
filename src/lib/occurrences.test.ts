// Same words in code files: the word at the cursor quietly, selected text clearly.

import { afterEach, describe, expect, it } from "vitest";
import { EditorSelection } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { createState } from "./editor";

Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect = () => new DOMRect();

let view: EditorView;
afterEach(() => view.destroy());

/** Opens `text` with "|" at the cursor, or at both ends of the selection. */
function open(text: string, path = "a.py") {
  const parts = text.split("|");
  const from = parts[0].length;
  view = new EditorView({ state: createState(parts.join(""), { onChange() {}, onCursor() {} }, path), parent: document.body });
  view.dispatch({ selection: { anchor: from, head: parts.length > 2 ? from + parts[1].length : from } });
}
const marks = (cls: string) => [...view.dom.querySelectorAll(`.${cls}`)].map((e) => [view.posAtDOM(e), e.textContent]);
const quiet = () => marks("cm-same-word");
const clear = () => marks("cm-same-text");

describe("same words in code", () => {
  it("marks the word at the cursor and its like quietly, whole words only", () => {
    open("lo|ad reload load Load");
    expect(quiet()).toEqual([[0, "load"], [12, "load"]]);
    expect(clear()).toEqual([]);
  });

  it("marks nothing for a word that's there once, or between signs", () => {
    open("on|e two");
    expect(quiet()).toEqual([]);
    view.destroy();
    open("( | ) ( )");
    expect(quiet()).toEqual([]);
  });

  it("marks a selected word's like clearly", () => {
    open("|load| reload load");
    expect(clear()).toEqual([[12, "load"]]);
    expect(quiet()).toEqual([]);
  });

  it("takes any selected expression, and part of a word", () => {
    open("|f(x)| + f(x) + f(y)");
    expect(clear().map(([at]) => at)).toEqual([7]);
    view.destroy();
    open("|val|ue_1 value_2");
    expect(clear()).toEqual([[8, "val"]]);
  });

  it("leaves out spaces and lone signs", () => {
    for (const text of ["a|  |b  c", "a|(|b(c"]) {
      open(text);
      expect(clear()).toEqual([]);
      view.destroy();
    }
    open("a");
  });

  it("keeps marking the rest while several are selected", () => {
    open("|x1| x1 x1");
    view.dispatch({ selection: EditorSelection.create([EditorSelection.range(0, 2), EditorSelection.range(3, 5)]) });
    expect(view.state.selection.ranges.length).toBe(2);
    expect(clear()).toEqual([[6, "x1"]]);
  });

  it("isn't in notes", () => {
    open("lo|ad load", "n.md");
    expect(quiet()).toEqual([]);
  });
});
