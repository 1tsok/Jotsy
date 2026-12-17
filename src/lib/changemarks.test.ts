// Change marks in code files: added, changed and removed lines against the saved text.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Text } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { api } from "./api";
import { app } from "./app.svelte";
import { changeMarks } from "./changemarks";

Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect = () => new DOMRect();

const doc = (s: string) => Text.of(s.split("\n"));

describe("change marks", () => {
  it("mark added, changed and removed lines", () => {
    const saved = "a\nb\nc\nd\ne\n";
    expect(changeMarks(saved, doc(saved))).toEqual([]);
    expect(changeMarks(saved, doc("a\nB\nc\nd\ne\n"))).toEqual([{ line: 2, kind: "changed" }]);
    expect(changeMarks(saved, doc("a\nb\nnew\nc\nd\ne\n"))).toEqual([{ line: 3, kind: "added" }]);
    expect(changeMarks(saved, doc("a\nb\ne\n"))).toEqual([{ line: 3, kind: "removed" }]);
  });

  it("mark every line of a file not saved yet", () => {
    expect(changeMarks(null, doc("x\ny"))).toEqual([
      { line: 1, kind: "added" },
      { line: 2, kind: "added" },
    ]);
  });
});

describe("change marks in the editor", () => {
  let view: EditorView;
  beforeEach(() => app.attachView((view = new EditorView({ parent: document.body }))));
  afterEach(async () => {
    for (const p of [...app.tabs]) await app.close(p, { save: false });
    view.destroy();
  });

  const shown = () => [...view.dom.querySelectorAll(".cm-changeGutter .cm-change-mark")].map((e) => e.className.replace("cm-change-mark cm-change-mark-", ""));

  it("show while editing a code file and go on save, but never in notes", async () => {
    await api.writeNote("m.py", "a = 1\nb = 2\n");
    await app.open("m.py");
    expect(shown()).toEqual([]);
    view.dispatch({ changes: { from: 4, to: 5, insert: "9" } });
    await vi.waitFor(() => expect(shown()).toEqual(["changed"]));
    await app.saveFile("m.py");
    await vi.waitFor(() => expect(shown()).toEqual([]));

    await api.writeNote("n.md", "text\n");
    await app.open("n.md");
    view.dispatch({ changes: { from: 0, insert: "more " } });
    await new Promise((r) => setTimeout(r, 300));
    expect(view.dom.querySelector(".cm-changeGutter")).toBeNull();
  });
});
