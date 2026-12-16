// Notes opened from outside the vault: editing in place and copying into the vault.

import { beforeEach, describe, expect, it } from "vitest";
import { EditorView } from "@codemirror/view";
import { api, isExternal } from "./api";
import { app } from "./app.svelte";
import { linkImagesWhenSaved } from "./editor";

// jsdom has no layout; CodeMirror measures text.
Range.prototype.getClientRects = () => [] as unknown as DOMRectList;

let outside = "";
const ORIGINAL = "# Report\n";
const type = (view: EditorView, insert: string) => view.dispatch({ changes: { from: view.state.doc.length, insert } });

beforeEach(async () => {
  for (const p of [...app.tabs]) await app.close(p);
  app.view?.destroy();
  app.attachView(new EditorView({ parent: document.body }));
  outside = (await api.pickOpenFile())!;
  await api.writeNote(outside, ORIGINAL);
  await app.openFile();
});

describe("a note outside the vault", () => {
  it("opens in place and saves to the original", async () => {
    expect(isExternal(app.active!)).toBe(true);
    type(app.view!, "edit");
    await app.flush();
    expect(await api.readNote(outside)).toBe(ORIGINAL + "edit");
  });

  it("goes on as the copy, leaving the original alone", async () => {
    type(app.view!, "before ");
    expect(await app.copyToVault(outside)).toBe(true);
    const copy = app.active!;
    expect(isExternal(copy)).toBe(false);
    expect(app.tabs).toEqual([copy]);
    expect(app.selectedPath).toBe(copy);
    expect(app.find(copy)).not.toBeNull();
    type(app.view!, "after");
    await app.flush();
    expect(await api.readNote(copy)).toBe(ORIGINAL + "before after");
    expect(await api.readNote(outside)).toBe(ORIGINAL + "before ");
  });

  it("keeps what is typed while the copy is being written", async () => {
    const copying = app.copyToVault(outside);
    type(app.view!, "late");
    await copying;
    await app.flush();
    expect(await api.readNote(app.active!)).toBe(ORIGINAL + "late");
    expect(app.saveStatus).toBe("saved");
  });

  it("moves into the vault before it gets an image", async () => {
    const adding = linkImagesWhenSaved(app.view!, async () => "a.png");
    app.closeModal(true);
    await adding;
    expect(isExternal(app.active!)).toBe(false);
    expect(app.view!.state.doc.toString()).toContain("![](a.png)");
    expect(await api.readNote(outside)).toBe(ORIGINAL);
  });

  it("stores no image when that is declined", async () => {
    let stored = false;
    const adding = linkImagesWhenSaved(app.view!, async () => ((stored = true), "a.png"));
    app.closeModal(false);
    await adding;
    expect(stored).toBe(false);
    expect(app.active).toBe(outside);
    expect(app.view!.state.doc.toString()).toBe(ORIGINAL);
  });
});
