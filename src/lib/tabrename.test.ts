// Rename… in a tab's menu: the name is edited in the tab, and the tab keeps its place and pin.

import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { EditorView } from "@codemirror/view";
import { api } from "./api";
import { app } from "./app.svelte";
import { tabMenu } from "./menus";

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

const OLD = "ext:C:\\Desktop\\p.txt";
const NEW = "ext:C:\\Desktop\\servers.txt";

it("renames a file from outside the vault in its tab", async () => {
  await api.writeNote("a.md", "a\n");
  await app.open("a.md", { newTab: true });
  await api.writeNote(OLD, "connect\n");
  await app.open(OLD, { newTab: true });
  app.togglePin(OLD);

  const item = tabMenu(OLD, () => {}).find((i) => i !== "sep" && i.label === "Rename…");
  expect(item).toBeTruthy();
  expect(item && item !== "sep" && item.shortcut).toBe("F2");
  if (item && item !== "sep") item.action?.();
  expect(app.renamingTab).toBe(OLD);

  const rename = vi.spyOn(api, "renameEntry").mockResolvedValue(NEW);
  await app.renameTab(OLD, "servers");
  // The field's blur after Enter doesn't rename again.
  await app.renameTab(NEW, "other");
  expect(rename).toHaveBeenCalledTimes(1);
  expect(rename).toHaveBeenCalledWith(OLD, "servers");
  rename.mockRestore();

  expect(app.renamingTab).toBeNull();
  expect(app.tabs).toEqual([NEW, "a.md"]);
  expect(app.isPinned(NEW)).toBe(true);
  expect(app.active).toBe(NEW);
  expect(app.tabLabel(NEW)).toBe("servers.txt");
});

it("leaves the file alone when the name is unchanged", async () => {
  await api.writeNote(OLD, "connect\n");
  await app.open(OLD, { newTab: true });
  app.renamingTab = OLD;
  const rename = vi.spyOn(api, "renameEntry");
  await app.renameTab(OLD, " p.txt ");
  expect(rename).not.toHaveBeenCalled();
  rename.mockRestore();
  expect(app.renamingTab).toBeNull();
});
