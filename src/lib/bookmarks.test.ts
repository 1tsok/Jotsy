// Bookmarks in code files: setting them, going between them, and keeping them through edits,
// reloads, renames and restarts.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EditorView, runScopeHandlers } from "@codemirror/view";
import { api } from "./api";
import { app } from "./app.svelte";
import { bookmarkedLines, savedBookmarks, setBookmarks } from "./bookmarks";

Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect = () => new DOMRect();

let view: EditorView;
let split: EditorView | null = null;
const lines = (v = view) => bookmarkedLines(v.state);
const cursorLine = () => view.state.doc.lineAt(view.state.selection.main.head).number;
const goTo = (n: number) => view.dispatch({ selection: { anchor: view.state.doc.line(n).from } });
const mark = (...n: number[]) => view.dispatch({ effects: setBookmarks.of(n) });
const press = (mods: KeyboardEventInit = {}) =>
  runScopeHandlers(view, new KeyboardEvent("keydown", { code: "F2", key: "F2", ...mods }), "editor");

async function openFile(path: string, content: string) {
  await api.writeNote(path, content);
  await app.open(path, { newTab: true });
}

beforeEach(() => {
  localStorage.clear();
  app.attachView((view = new EditorView({ parent: document.body })));
});

afterEach(async () => {
  for (const p of [...app.splitTabs]) await app.closeSplitTab(p, { save: false });
  split?.destroy();
  split = null;
  for (const p of [...app.tabs]) await app.close(p, { save: false });
  view.destroy();
});

describe("keys", () => {
  it("sets with Ctrl+F2 and goes around with F2 and Shift+F2", async () => {
    await openFile("a.py", "1\n2\n3\n4\n5");
    for (const n of [2, 4]) {
      goTo(n);
      expect(press({ ctrlKey: true })).toBe(true);
    }
    expect(lines()).toEqual([2, 4]);
    expect(view.dom.querySelectorAll(".cm-bookmarked")).toHaveLength(2);
    const visited = [press(), cursorLine(), press(), cursorLine(), press({ shiftKey: true }), cursorLine(), press({ shiftKey: true }), cursorLine()];
    expect(visited.filter((v) => typeof v === "number")).toEqual([2, 4, 2, 4]);
    press({ ctrlKey: true });
    expect(lines()).toEqual([2]);
  });

  it("does nothing in a note", async () => {
    await openFile("n.md", "1\n2");
    expect(press({ ctrlKey: true })).toBe(false);
    expect(view.dom.querySelector(".cm-bookmarkGutter")).toBeNull();
  });
});

describe("edits", () => {
  beforeEach(() => openFile("a.py", "1\n2\n3\n4\n5"));
  const line = (n: number) => view.state.doc.line(n);

  it("move a bookmark with its line", () => {
    mark(3);
    view.dispatch({ changes: { from: 0, insert: "new\n" } });
    expect(lines()).toEqual([4]);
    // Enter at the line's start pushes the line down.
    view.dispatch({ changes: { from: line(4).from, insert: "\n" } });
    expect(lines()).toEqual([5]);
    // Typing over its first character keeps it.
    view.dispatch({ changes: { from: line(5).from, to: line(5).to, insert: "x" } });
    expect(lines()).toEqual([5]);
    expect(savedBookmarks("a.py")).toEqual([5]);
  });

  it("drop it with a deleted line, and keep its neighbor's", () => {
    mark(3, 4);
    view.dispatch({ changes: { from: line(3).from, to: line(4).from } });
    expect(lines()).toEqual([3]);
    expect(line(3).text).toBe("4");
  });

  it("keep line numbers when the text is replaced as a whole", () => {
    mark(2, 5);
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: "a\nb\nc" } });
    expect(lines()).toEqual([2]);
  });
});

describe("kept per file", () => {
  it("come back when the file is opened again, and follow a rename", async () => {
    await openFile("a.py", "1\n2\n3");
    mark(2);
    await app.close("a.py");
    await app.open("a.py");
    expect(lines()).toEqual([2]);
    app.renamingPath = "a.py";
    (app as unknown as { remapPaths(a: string, b: string): void }).remapPaths("a.py", "b.py");
    expect(savedBookmarks("b.py")).toEqual([2]);
    expect(savedBookmarks("a.py")).toEqual([]);
  });

  it("survive a reload from disk", async () => {
    await openFile("run.log", "1\n2\n3\n");
    mark(2);
    (app as unknown as { loadFromDisk(p: string, t: string): void }).loadFromDisk("run.log", "1\n2\n3\n4\n");
    expect(lines()).toEqual([2]);
  });

  it("are the same in both panes", async () => {
    await openFile("a.py", "1\n2\n3");
    mark(1);
    await app.openToRight("a.py");
    app.splitView = split = new EditorView({ parent: document.body, state: app.splitStateFor("a.py") });
    expect(lines(split)).toEqual([1]);
    mark(1, 3);
    expect(lines(split)).toEqual([1, 3]);
    split.dispatch({ effects: setBookmarks.of([2]) });
    expect(lines()).toEqual([2]);
    expect(savedBookmarks("a.py")).toEqual([2]);
  });
});
