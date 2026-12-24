// Code files are saved on Ctrl+S only: the unsaved mark, closing, changes made by other apps,
// Revert, and unsaved edits kept for the next start. Notes keep saving themselves.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EditorView } from "@codemirror/view";
import { undo } from "@codemirror/commands";
import { api } from "./api";
import { app } from "./app.svelte";

// jsdom measures no text.
Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect = () => new DOMRect();

let view: EditorView;
const type = (text: string) =>
  view.dispatch({ changes: { from: view.state.doc.length, insert: text }, userEvent: "input.type" });
const text = () => view.state.doc.toString();
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const internals = app as unknown as { keepsSession: boolean; restoreSession(): Promise<void>; reloadFromDisk(): Promise<void> };

/** Waits for a choose dialog and answers it. */
async function answer(value: string | null) {
  await vi.waitFor(() => expect(app.modal?.kind).toBe("choose"));
  const choices = (app.modal as unknown as { choices: { value: string }[] }).choices.map((c) => c.value);
  app.closeModal(value);
  return choices;
}

async function openCode(path = "a.py", content = "x = 1\n") {
  await api.writeNote(path, content);
  await app.open(path, { newTab: true });
}

beforeEach(() => {
  app.attachView((view = new EditorView({ parent: document.body })));
});

afterEach(async () => {
  internals.keepsSession = false;
  for (const p of [...app.splitTabs]) await app.closeSplitTab(p, { save: false });
  for (const p of [...app.tabs]) await app.close(p, { save: false });
  localStorage.removeItem("jotsy.mock.unsaved");
  view.destroy();
});

describe("a code file", () => {
  it("waits for Ctrl+S, marked unsaved until then, and not after undoing back", async () => {
    await openCode();
    type("y = 2\n");
    expect(app.unsaved.has("a.py")).toBe(true);
    await pause(700);
    expect(await api.readNote("a.py")).toBe("x = 1\n");

    await app.saveNow();
    expect(await api.readNote("a.py")).toBe("x = 1\ny = 2\n");
    expect(app.unsaved.has("a.py")).toBe(false);

    type("z");
    expect(app.unsaved.has("a.py")).toBe(true);
    undo(view);
    expect(app.unsaved.has("a.py")).toBe(false);
  });

  it("keeps notes saving themselves", async () => {
    await api.writeNote("n.md", "one\n");
    await app.open("n.md", { newTab: true });
    type("two\n");
    expect(app.unsaved.size).toBe(0);
    await vi.waitFor(() => expect(api.readNote("n.md")).resolves.toBe("one\ntwo\n"));
  });

  it("is read again on coming back to the window only if it changed on disk", async () => {
    await openCode();
    await internals.reloadFromDisk();
    const read = vi.spyOn(api, "readNote");
    await internals.reloadFromDisk();
    expect(read).not.toHaveBeenCalled();

    await api.writeNote("a.py", "x = 2\n");
    await internals.reloadFromDisk();
    expect(text()).toBe("x = 2\n");

    // Put off while another dialog is open, not forgotten.
    type("mine\n");
    await api.writeNote("a.py", "x = 3\n");
    app.modal = { kind: "choose" } as unknown as typeof app.modal;
    await internals.reloadFromDisk();
    app.modal = null;
    const back = internals.reloadFromDisk();
    await answer("load");
    await back;
    expect(text()).toBe("x = 3\n");
    read.mockRestore();
  });

  it("asks before closing with unsaved edits: cancel, save or drop them", async () => {
    await openCode();
    type("y = 2\n");
    const cancelled = app.close("a.py");
    expect(await answer(null)).toEqual(["discard", "save"]);
    expect(await cancelled).toBe(false);
    expect(app.tabs).toContain("a.py");

    const saved = app.close("a.py");
    await answer("save");
    expect(await saved).toBe(true);
    expect(app.tabs).not.toContain("a.py");
    expect(await api.readNote("a.py")).toBe("x = 1\ny = 2\n");

    await openCode("b.py");
    type("lost\n");
    const dropped = app.close("b.py");
    await answer("discard");
    expect(await dropped).toBe(true);
    expect(await api.readNote("b.py")).toBe("x = 1\n");
    expect(app.unsaved.size).toBe(0);
  });

  it("asks nothing while the split pane still shows it", async () => {
    await openCode();
    await app.openToRight("a.py");
    type("y = 2\n");
    expect(await app.close("a.py")).toBe(true);
    expect(app.modal).toBeNull();
    expect(app.unsaved.has("a.py")).toBe(true);
    const closing = app.closeSplitTab("a.py");
    await answer("discard");
    expect(await closing).toBe(true);
  });

  it("keeps its tab when another file would replace it", async () => {
    await openCode();
    type("y = 2\n");
    await api.writeNote("b.py", "b\n");
    await app.open("b.py");
    expect(app.tabs).toEqual(expect.arrayContaining(["a.py", "b.py"]));
  });

  it("follows other apps' changes, and asks when it has unsaved edits", async () => {
    await openCode();
    await api.writeNote("a.py", "outside\n");
    await internals.reloadFromDisk();
    expect(text()).toBe("outside\n");
    expect(app.unsaved.has("a.py")).toBe(false);

    type("mine\n");
    await api.writeNote("a.py", "again\n");
    const reload = internals.reloadFromDisk();
    await answer("keep");
    await reload;
    expect(text()).toBe("outside\nmine\n");
    expect(app.unsaved.has("a.py")).toBe(true);
    // Kept over that version: saving asks no more.
    await app.saveNow();
    expect(app.modal).toBeNull();
    expect(await api.readNote("a.py")).toBe("outside\nmine\n");
  });

  it("asks before saving over another app's change, and undo brings the edits back", async () => {
    await openCode();
    type("mine\n");
    await api.writeNote("a.py", "outside\n");
    const saving = app.saveNow();
    await answer("load");
    await saving;
    expect(text()).toBe("outside\n");
    expect(app.unsaved.has("a.py")).toBe(false);
    undo(view);
    expect(text()).toBe("x = 1\nmine\n");
    expect(app.unsaved.has("a.py")).toBe(true);
  });

  it("reverts to the file on disk", async () => {
    await openCode();
    type("mine\n");
    await app.revert("a.py");
    expect(text()).toBe("x = 1\n");
    expect(app.unsaved.size).toBe(0);
    undo(view);
    expect(text()).toBe("x = 1\nmine\n");
  });

  it("keeps unsaved edits when Jotsy closes, and drops them once saved", async () => {
    internals.keepsSession = true;
    await openCode();
    type("mine\n");
    expect(await app.readyToClose()).toBe(true);
    expect(await api.unsavedFiles()).toEqual([{ path: "a.py", text: "x = 1\nmine\n" }]);
    expect(await api.readNote("a.py")).toBe("x = 1\n");
    await app.saveNow();
    await vi.waitFor(() => expect(api.unsavedFiles()).resolves.toEqual([]));
  });

  it("comes back unsaved on the next start, even with its tab lost", async () => {
    await api.writeNote("r.py", "on disk\n");
    await api.writeNote("s.py", "on disk too\n");
    await api.keepUnsaved("r.py", "edited\n");
    await api.keepUnsaved("s.py", "edited too\n");
    localStorage.setItem("jotsy.session", JSON.stringify({ tabs: ["r.py"], active: "r.py" }));
    await internals.restoreSession();
    expect(app.tabs).toEqual(["r.py", "s.py"]);
    expect(text()).toBe("edited\n");
    expect([...app.unsaved].sort()).toEqual(["r.py", "s.py"]);
    expect(await api.readNote("r.py")).toBe("on disk\n");
    // Not undoable past the start.
    undo(view);
    expect(text()).toBe("edited\n");
  });
});
