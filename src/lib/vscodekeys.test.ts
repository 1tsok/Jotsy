// VS Code editing keys in code files.

import { describe, expect, it } from "vitest";
import { EditorSelection, EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { createState } from "./editor";
import { cursorsAtLineEnds, insertLineAbove, skipOccurrence } from "./vscodekeys";

Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect = () => new DOMRect();

const view = (doc: string, selection: EditorSelection) => new EditorView({ state: EditorState.create({ doc, selection, extensions: EditorState.allowMultipleSelections.of(true) }) });
const ranges = (v: EditorView) => v.state.selection.ranges.map((r) => [r.from, r.to]);

describe("VS Code keys", () => {
  it("Ctrl+K Ctrl+D skips the current match for the next one", () => {
    const v = view("ab ab ab", EditorSelection.create([EditorSelection.range(0, 2), EditorSelection.range(3, 5)], 1));
    skipOccurrence(v);
    expect(ranges(v)).toEqual([[0, 2], [6, 8]]);
    expect(v.state.selection.main.from).toBe(6);
    // Ctrl+D keeps the first match as the main one; the skipped one is still the last found.
    const w = view("x = 1\nx = 2\nx = 3", EditorSelection.create([EditorSelection.range(0, 1), EditorSelection.range(6, 7)], 0));
    skipOccurrence(w);
    expect(ranges(w)).toEqual([[0, 1], [12, 13]]);
  });

  it("Shift+Alt+I puts a cursor at the end of each selected line", () => {
    const v = view("one\ntwo\nthree\nfour", EditorSelection.single(1, 8));
    cursorsAtLineEnds(v);
    expect(ranges(v)).toEqual([[3, 3], [7, 7]]);
  });

  it("Ctrl+Shift+Enter opens an indented line above", () => {
    const v = view("if x:\n    y = 1", EditorSelection.single(12));
    insertLineAbove(v);
    expect(v.state.doc.toString()).toBe("if x:\n    \n    y = 1");
    expect(v.state.selection.main.head).toBe(10);
  });
});

describe("code files", () => {
  it("allow several cursors, notes stay with one", () => {
    const hooks = { onChange() {}, onCursor() {} };
    expect(createState("x", hooks, "a.py").facet(EditorState.allowMultipleSelections)).toBe(true);
    expect(createState("x", hooks, "a.md").facet(EditorState.allowMultipleSelections)).toBe(false);
  });
});

describe("Ctrl+P", () => {
  it("lists open tabs first, then vault files, each once, without the ext: prefix", async () => {
    const { app } = await import("./app.svelte");
    app.tree = [
      { name: "Projects", path: "Projects", is_dir: true, children: [{ name: "plan.md", path: "Projects/plan.md", is_dir: false, children: [] }] },
      { name: "notes.md", path: "notes.md", is_dir: false, children: [] },
    ];
    app.tabs = ["notes.md", "ext:C:\\Work\\tool.py"];
    const shown = app.quickOpen();
    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));
    const modal = app.modal as unknown as { options: { label: string; hint?: string }[] };
    expect(modal.options.map((o) => `${o.label}|${o.hint}`)).toEqual(["notes.md|", "tool.py|C:\\Work", "plan.md|Projects"]);
    app.closeModal(null);
    await shown;
    app.tabs = [];
  });
});
