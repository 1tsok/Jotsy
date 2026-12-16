// Files that aren't notes open as code: no Markdown preview, keys or menu items.

import { afterEach, describe, expect, it, vi } from "vitest";
import { EditorView, runScopeHandlers } from "@codemirror/view";
import { getIndentUnit, language } from "@codemirror/language";
import { createState } from "./editor";
import { indentOf, isCode } from "./codefile";
import { api, fileKind } from "./api";
import { app } from "./app.svelte";
import { editorMenu } from "./menus";

// jsdom has no layout; CodeMirror measures text.
Range.prototype.getClientRects = () => [] as unknown as DOMRectList;

const JSON_TEXT = '{\n  "tags": ["*a*", "# b"],\n  "url": "https://example.com"\n}\n';
let view: EditorView;
afterEach(() => view?.destroy());

const open = (path: string, doc = JSON_TEXT) =>
  (view = new EditorView({ state: createState(doc, { onChange() {}, onCursor() {} }, path), parent: document.body }));
const labels = () => editorMenu(view).map((i) => (i === "sep" ? "-" : i.label));
const ctrl = (key: string) =>
  runScopeHandlers(view, new KeyboardEvent("keydown", { key, code: `Key${key.toUpperCase()}`, ctrlKey: true, cancelable: true }), "editor");

describe("a code file", () => {
  it("shows its text as written, in its own language", async () => {
    open("ext:C:\\a\\test.json");
    expect(isCode(view.state)).toBe(true);
    expect(view.contentDOM.textContent).toContain('["*a*", "# b"]');
    expect(view.dom.querySelector(".cm-link")).toBeNull();
    await vi.waitFor(() => expect(view.state.facet(language)?.name).toBe("json"));
    expect(view.contentDOM.textContent).toContain("https://example.com");
  });

  it("ignores formatting hotkeys and hides formatting in the menu", () => {
    open("a.json");
    view.dispatch({ selection: { anchor: 6 } });
    for (const k of ["b", "i", "e", "d"]) expect(ctrl(k)).toBe(true);
    expect(view.state.doc.toString()).toBe(JSON_TEXT);
    expect(labels()).toEqual(["Cut", "Copy", "Paste", "Paste as plain text", "Select all"]);
  });

  it("indents the way the file does", () => {
    expect(indentOf(JSON_TEXT)).toBe("  ");
    expect(indentOf("a:\n\tb\n")).toBe("\t");
    expect(indentOf("/**\n * doc\n */\nf() {\n    x\n}")).toBe("    ");
    open("a.json");
    expect(getIndentUnit(view.state)).toBe(2);
  });

  it("names its kind", () => {
    expect(["a.json", "a.PY", "a.log", "a.txt", "a.md"].map(fileKind)).toEqual(["JSON", "Python", "Plain text", "Plain text", "Markdown"]);
  });

  it("stays code when copied to the vault, and follows a rename", async () => {
    const path = "ext:C:\\a\\tool.py";
    await api.writeNote(path, "# not a heading\nx = 1\n");
    app.attachView((view = new EditorView({ parent: document.body })));
    await app.open(path);
    await app.copyToVault(path);
    expect(app.active).toBe("tool.py");
    expect(isCode(view.state)).toBe(true);
    expect(view.contentDOM.textContent).toContain("# not a heading");
    app.renamingPath = "tool.py";
    await app.rename("tool.py", "tool.md");
    expect(app.active).toBe("tool.md");
    expect(isCode(view.state)).toBe(false);
    app.renamingPath = "tool.md";
    await app.rename("tool.md", "tool.json");
    expect(isCode(view.state)).toBe(true);
    await vi.waitFor(() => expect(view.state.facet(language)?.name).toBe("json"));
  });

  it("becomes a note when its copy in the vault is one", async () => {
    const path = "ext:C:\\a\\test.json";
    await api.writeNote(path, JSON_TEXT);
    app.attachView((view = new EditorView({ parent: document.body })));
    await app.open(path);
    expect(isCode(view.state)).toBe(true);
    const copy = vi.spyOn(api, "copyToVault").mockResolvedValue("test.json.txt");
    await app.copyToVault(path);
    copy.mockRestore();
    expect(app.active).toBe("test.json.txt");
    expect(isCode(view.state)).toBe(false);
  });
});

it("leaves notes as they were", () => {
  open("a.md", "**b**");
  expect(isCode(view.state)).toBe(false);
  expect(view.contentDOM.textContent).toBe("b");
  expect(labels()).toContain("Format");
});
