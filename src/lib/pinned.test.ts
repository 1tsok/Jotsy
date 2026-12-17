// Pinned tabs: first in their pane, kept when another file opens, not closed by Ctrl+W.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EditorView } from "@codemirror/view";
import { api } from "./api";
import { app } from "./app.svelte";

Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect = () => new DOMRect();

let view: EditorView;

beforeEach(() => {
  app.attachView((view = new EditorView({ parent: document.body })));
});

afterEach(async () => {
  for (const p of [...app.pinned]) app.togglePin(p);
  for (const p of [...app.tabs]) await app.close(p, { save: false });
  view.destroy();
});

async function openAll(...paths: string[]) {
  for (const p of paths) {
    await api.writeNote(p, `${p}\n`);
    await app.open(p, { newTab: true });
  }
}

describe("pinned tabs", () => {
  it("move to the front, in the order they were pinned", async () => {
    await openAll("a.py", "b.py", "c.py");
    app.togglePin("c.py");
    app.togglePin("b.py");
    expect(app.tabs).toEqual(["c.py", "b.py", "a.py"]);
    // Unpinned, a tab goes to the start of the rest.
    app.togglePin("c.py");
    expect(app.tabs).toEqual(["b.py", "c.py", "a.py"]);
  });

  it("stay in their group when dragged", async () => {
    await openAll("a.py", "b.py", "c.py");
    app.togglePin("a.py");
    app.moveTab("c.py", 0);
    expect(app.tabs).toEqual(["a.py", "c.py", "b.py"]);
    app.moveTab("a.py", 2);
    expect(app.tabs).toEqual(["a.py", "c.py", "b.py"]);
  });

  it("aren't replaced by a file opened over them", async () => {
    await openAll("a.py");
    app.togglePin("a.py");
    await api.writeNote("b.py", "b\n");
    await app.open("b.py");
    expect(app.tabs).toEqual(["a.py", "b.py"]);
    // New tabs open after the pinned ones, even from a pinned tab.
    await openAll("c.py");
    app.togglePin("c.py");
    await app.open("a.py");
    await openAll("d.py");
    expect(app.tabs).toEqual(["a.py", "c.py", "d.py", "b.py"]);
  });

  it("aren't closed by Ctrl+W, and are kept for the next start", async () => {
    await openAll("a.py", "b.py");
    app.togglePin("a.py");
    await app.open("a.py");
    app.closeActiveTab();
    expect(app.tabs).toContain("a.py");
    // Sessions are kept once Jotsy has started; tests don't start it.
    const s = app as unknown as { keepsSession: boolean };
    s.keepsSession = true;
    app.saveSession();
    s.keepsSession = false;
    expect(JSON.parse(localStorage.getItem("jotsy.session") ?? "{}").pinned).toEqual(["a.py"]);
    // Closed from the menu, the pin goes with it.
    await app.close("a.py");
    expect(app.isPinned("a.py")).toBe(false);
  });
});
