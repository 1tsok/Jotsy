// The language picked for a kind of file in the status bar.

import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { EditorView } from "@codemirror/view";
import { language } from "@codemirror/language";
import { api, fileKind } from "./api";
import { app } from "./app.svelte";
import { bookmarkedLines, setBookmarks } from "./bookmarks";
import { hasLanguage, indentIn, isCode, isJson } from "./codefile";
import { choiceScope } from "./langchoice";
import { languageMenu } from "./menus";
import type { MenuItem } from "./menu";

Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect = () => new DOMRect();

let view: EditorView;
beforeEach(() => app.attachView((view = new EditorView({ parent: document.body }))));
afterEach(async () => {
  for (const p of [...app.tabs]) await app.close(p, { save: false });
  localStorage.removeItem("jotsy.fileLanguages");
  view.destroy();
});

const open = async (path: string, text: string) => {
  await api.writeNote(path, text);
  await app.open(path, { newTab: true });
};
const parts = () => [".cm-lineNumbers", ".cm-minimap"].map((s) => !!view.dom.querySelector(s));
const checked = (name: string) => languageMenu(name).filter((i): i is MenuItem => i !== "sep" && !!i.checked).map((i) => i.label);

it("covers an extension, or the name of a file without one", () => {
  expect(["a.FOO", "x.tar.gz", "Makefile", ".gitignore"].map(choiceScope)).toEqual(["*.foo", "*.gz", "makefile", ".gitignore"]);
});

it("goes for every open and later file of the kind, and back to Auto", async () => {
  await open("one.foo", "def f():\n  pass\n");
  await open("two.foo", "x = 1\n");
  await open("other.bar", "x\n");
  await app.open("two.foo");
  expect(hasLanguage(view.state)).toBe(false);
  expect(checked("two.foo")).toEqual(["Auto (Plain text)"]);

  app.setFileLanguage("Python");
  expect(fileKind("two.foo")).toBe("Python");
  expect(checked("two.foo")).toEqual(["Python"]);
  await vi.waitFor(() => expect(view.state.facet(language)?.name).toBe("python"));
  expect(parts()).toEqual([true, true]);
  await app.open("one.foo");
  expect(hasLanguage(view.state)).toBe(true);
  expect(parts()).toEqual([true, true]);
  await app.open("other.bar");
  expect(hasLanguage(view.state)).toBe(false);
  await open("three.foo", "y = 2\n");
  expect(hasLanguage(view.state)).toBe(true);

  app.setFileLanguage(null);
  expect(hasLanguage(view.state)).toBe(false);
  expect(parts()).toEqual([false, false]);
  expect(fileKind("one.foo")).toBe("Plain text");
});

it("keeps the edits, the bookmarks and the picked indent", async () => {
  await open("a.foo", "one\ntwo\n");
  view.dispatch({ changes: { from: 0, insert: "new " }, effects: setBookmarks.of([2]), userEvent: "input.type" });
  app.setFileIndent({ tabs: false, size: 3 });
  app.setFileLanguage("JSON");
  expect(view.state.doc.toString()).toBe("new one\ntwo\n");
  expect(app.unsaved.has("a.foo")).toBe(true);
  expect(bookmarkedLines(view.state)).toEqual([2]);
  expect(indentIn(view.state)).toEqual({ tabs: false, size: 3 });
  expect(isJson(view.state)).toBe(true);
});

it("can make a known file plain text, and lists a rare language once picked", async () => {
  await open("a.py", "x = 1\n");
  app.setFileLanguage("text");
  expect([isCode(view.state), hasLanguage(view.state), fileKind("a.py")]).toEqual([true, false, "Plain text"]);
  expect(checked("a.py")).toEqual(["Plain text"]);
  app.setFileLanguage("Lua");
  expect(checked("a.py")).toEqual(["Lua"]);
});
