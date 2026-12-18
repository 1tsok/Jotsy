// The minimap in code files.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EditorView } from "@codemirror/view";
import { api } from "./api";
import { app } from "./app.svelte";
import { mapWindow } from "./minimap";

Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect = () => new DOMRect();
HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement["getContext"];

describe("minimap window", () => {
  it("shows the whole file when it fits", () => {
    expect(mapWindow({ lines: 50, fit: 200, first: 10, visible: 30, scrolled: 0.4 })).toEqual({ start: 0, sliderTop: 9, sliderLines: 30 });
  });

  it("slides through a long file with the scroll", () => {
    expect(mapWindow({ lines: 1200, fit: 200, first: 1, visible: 40, scrolled: 0 }).start).toBe(0);
    expect(mapWindow({ lines: 1200, fit: 200, first: 1161, visible: 40, scrolled: 1 })).toEqual({ start: 1000, sliderTop: 160, sliderLines: 40 });
  });
});

describe("minimap in the editor", () => {
  let view: EditorView;
  beforeEach(() => app.attachView((view = new EditorView({ parent: document.body }))));
  afterEach(async () => {
    app.setMinimap(true);
    for (const p of [...app.tabs]) await app.close(p, { save: false });
    view.destroy();
  });
  const shown = () => !!view.dom.querySelector(".cm-minimap");

  it("is in code files, not in notes, and Settings turns it off", async () => {
    await api.writeNote("m.py", "a = 1\n");
    await api.writeNote("n.md", "text\n");
    await app.open("m.py");
    expect(shown()).toBe(true);
    app.setMinimap(false);
    expect(shown()).toBe(false);
    app.setMinimap(true);
    expect(shown()).toBe(true);
    await app.open("n.md");
    expect(shown()).toBe(false);
  });
});
