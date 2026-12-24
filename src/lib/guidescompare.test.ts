// Indent guides in code files, and comparing two files or a file with its saved text.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EditorView } from "@codemirror/view";
import { Text } from "@codemirror/state";
import { api } from "./api";
import { app, isDiskCopy } from "./app.svelte";
import { compareDocs, diffParts } from "./diffview";

Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect = () => new DOMRect();
HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement["getContext"];

let view: EditorView;

beforeEach(() => {
  app.attachView((view = new EditorView({ parent: document.body })));
});

afterEach(async () => {
  app.setIndentGuides(true);
  app.endDiff();
  for (const p of [...app.splitTabs]) await app.closeSplitTab(p, { save: false });
  for (const p of [...app.tabs]) await app.close(p, { save: false });
  split?.destroy();
  split = null;
  view.destroy();
});

let split: EditorView | null = null;

/** What SplitPane does when the split pane opens: an editor of its own for its front tab. */
function showSplit() {
  if (!app.splitPath) return;
  split?.destroy();
  split = new EditorView({ parent: document.body, state: app.splitStateFor(app.splitPath) });
  app.splitView = split;
}

const marked = (v: EditorView, side: "a" | "b") => v.dom.querySelectorAll(`.cm-diff-line.cm-diff-${side}`).length;

async function openFile(path: string, content: string) {
  await api.writeNote(path, content);
  await app.open(path, { newTab: true });
}

describe("indent guides", () => {
  it("show in code files as Settings say, never in notes", async () => {
    await openFile("a.py", "def f():\n    if x:\n        y()\n");
    expect(view.dom.querySelector(".cm-indent-markers")).not.toBeNull();
    app.setIndentGuides(false);
    expect(view.dom.querySelector(".cm-indent-markers")).toBeNull();
    expect(localStorage.getItem("jotsy.indentGuides")).toBe("false");
    app.setIndentGuides(true);
    await openFile("n.md", "- a\n\t- b\n");
    expect(view.dom.querySelector(".cm-indent-markers")).toBeNull();
  });
});

describe("compare", () => {
  it("puts the other tab in the split pane and marks both sides", async () => {
    await openFile("one.py", "fps = 24\nres = 1920\naa = True\n");
    await openFile("two.py", "fps = 24\nres = 3840\naa = True\nnew = 1\n");
    const comparing = app.compareWith("one.py");
    await vi.waitFor(() => expect(app.modal?.kind).toBe("pick"));
    expect((app.modal as { options: { value: string }[] }).options.map((o) => o.value)).toEqual(["two.py"]);
    app.closeModal("two.py");
    await comparing;
    showSplit();

    // Left: the file it was asked for; right: the other one, moved over from the main pane.
    expect(app.active).toBe("one.py");
    expect(app.tabs).toEqual(["one.py"]);
    expect(app.splitPath).toBe("two.py");
    expect(app.diffShown).toBe(true);
    await vi.waitFor(() => expect(app.diffChunks.length).toBe(2));
    expect(marked(view, "a")).toBe(1);
    expect(marked(split!, "b")).toBe(2);
    // The left side has a gap where the right has its extra line.
    expect(view.dom.querySelectorAll(".cm-diff-gap").length).toBe(1);

    // Editing works out the comparison again.
    split!.dispatch({ changes: { from: split!.state.doc.length - 8, to: split!.state.doc.length } });
    await vi.waitFor(() => expect(app.diffChunks.length).toBe(1));

    // Going between changes, then ending it: the marks go, both files stay open.
    view.dispatch({ selection: { anchor: 0 } });
    app.stepDiff(true);
    expect(view.state.doc.lineAt(view.state.selection.main.head).number).toBe(2);
    app.endDiff();
    expect(app.diffShown).toBe(false);
    expect(marked(view, "a") + marked(split!, "b")).toBe(0);
    expect(app.splitPath).toBe("two.py");
  });

  it("shows the differences on a minimap, in plain text only while comparing", async () => {
    await openFile("one.txt", "a\nb\nc\n");
    await openFile("two.txt", "a\nx\nc\nd\n");
    const map = (v: EditorView) => !!v.dom.querySelector(".cm-minimap") && v.dom.classList.contains("cm-has-minimap");
    expect(map(view)).toBe(false);
    const comparing = app.compareWith("one.txt");
    await vi.waitFor(() => expect(app.modal?.kind).toBe("pick"));
    app.closeModal("two.txt");
    await comparing;
    showSplit();
    await vi.waitFor(() => expect(app.diffChunks.length).toBe(2));
    expect([map(view), map(split!)]).toEqual([true, true]);
    expect(diffParts(view.state)).toMatchObject({ side: "a", lines: [2], gaps: [{ line: 4, before: false }] });
    expect(diffParts(split!.state)).toMatchObject({ side: "b", lines: [2, 4], gaps: [] });
    // Marks move with an edit at once.
    view.dispatch({ changes: { from: 0, insert: "new\n" } });
    expect(diffParts(view.state)?.lines).toEqual([3]);
    app.endDiff();
    expect([map(view), map(split!)]).toEqual([false, false]);
  });

  it("compares unsaved edits with the read-only text on disk", async () => {
    await openFile("c.py", "MAX = 10\n");
    view.dispatch({ changes: { from: 6, to: 8, insert: "25" } });
    await app.compareWithDisk("c.py");
    showSplit();
    const disk = app.splitPath!;
    expect(isDiskCopy(disk)).toBe(true);
    expect(app.tabLabel(disk)).toBe("c.py · on disk");
    expect(split!.state.doc.toString()).toBe("MAX = 10\n");
    expect(split!.state.readOnly).toBe(true);
    await vi.waitFor(() => expect(app.diffChunks.length).toBe(1));
    // The edits stay unsaved, and the disk copy isn't kept for the next start.
    expect(app.unsaved.has("c.py")).toBe(true);
    const s = app as unknown as { keepsSession: boolean };
    s.keepsSession = true;
    app.saveSession();
    s.keepsSession = false;
    const saved = JSON.parse(localStorage.getItem("jotsy.session") ?? "{}");
    expect(saved.tabs).toEqual(["c.py"]);
    expect(saved.splitTabs).not.toContain(disk);
    // Closing the copy ends the comparison.
    await app.closeSplitTab(disk);
    expect(app.diff).toBeNull();
  });

  it("asks for another tab when there is none", async () => {
    await openFile("solo.txt", "x\n");
    const fail = vi.spyOn(app, "fail");
    await app.compareWith("solo.txt");
    expect(fail).toHaveBeenCalledWith("Open another file in a tab to compare with.");
    expect(app.diff).toBeNull();
  });

  it("lines the two sides up with gaps", () => {
    const r = compareDocs(Text.of(["a", "b", "c", ""]), Text.of(["a", "x", "y", "z", "c", ""]));
    expect(r.a.lines).toEqual([2]);
    expect(r.b.lines).toEqual([2, 3, 4]);
    // Two lines short on the left, after its changed line.
    expect(r.a.gaps).toEqual([{ pos: 3, lines: 2, before: false }]);
    expect(r.b.gaps).toEqual([]);
    // Lines only the right side has: a gap on the left before the line where they'd be.
    const add = compareDocs(Text.of(["a", "c"]), Text.of(["a", "b", "c"]));
    expect(add.a.lines).toEqual([]);
    expect(add.a.gaps).toEqual([{ pos: 2, lines: 1, before: true }]);
  });
});
