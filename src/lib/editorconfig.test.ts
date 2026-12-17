// .editorconfig: section globs, which rules win, and how open code files follow them.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EditorView } from "@codemirror/view";
import { matches, rulesFor } from "./editorconfig";
import { api } from "./api";
import { app } from "./app.svelte";
import { indentMenu } from "./menus";
import type { MenuItem } from "./menu";

// jsdom measures no text.
Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect = () => new DOMRect();

describe("section globs", () => {
  it("match a file name in any folder unless they hold a slash", () => {
    expect(matches("*", "a.py")).toBe(true);
    expect(matches("*.py", "src/deep/a.py")).toBe(true);
    expect(matches("*.py", "a.pyc")).toBe(false);
    expect(matches("Makefile", "sub/Makefile")).toBe(true);
    expect(matches("src/*.py", "src/a.py")).toBe(true);
    expect(matches("src/*.py", "src/x/a.py")).toBe(false);
    expect(matches("/src/*.py", "src/a.py")).toBe(true);
    expect(matches("src/*.py", "lib/src/a.py")).toBe(false);
  });

  it("know **, ?, [sets], {alternatives} and {number ranges}", () => {
    expect(matches("src/**/*.py", "src/a.py")).toBe(true);
    expect(matches("src/**/*.py", "src/x/y/a.py")).toBe(true);
    expect(matches("**/a.py", "a.py")).toBe(true);
    expect(matches("?.py", "a.py")).toBe(true);
    expect(matches("?.py", "ab.py")).toBe(false);
    expect(matches("[ab].py", "b.py")).toBe(true);
    expect(matches("[!ab].py", "b.py")).toBe(false);
    expect(matches("*.{js,ts}", "a.ts")).toBe(true);
    expect(matches("*.{js,ts}", "a.json")).toBe(false);
    expect(matches("{src,lib/{x,y}}/*.c", "lib/y/a.c")).toBe(true);
    expect(matches("{a}.py", "{a}.py")).toBe(true);
    expect(matches("file{1..3}.txt", "file2.txt")).toBe(true);
    expect(matches("file{1..3}.txt", "file4.txt")).toBe(false);
    expect(matches("a\\*.py", "a*.py")).toBe(true);
    expect(matches("a\\*.py", "ab.py")).toBe(false);
  });
});

describe("rules", () => {
  const file = (id: string, rel: string, text: string) => ({ id, rel, text });

  it("take nearer files and later sections over earlier ones", () => {
    const r = rulesFor([
      file("p/.editorconfig", "a.py", "[*.py]\nindent_size = 2\n[a.py]\nindent_style = tab\n"),
      file(".editorconfig", "p/a.py", "root = true\n[*]\nindent_style = space\nindent_size = 4\nend_of_line = crlf\n[*.md]\ntrim_trailing_whitespace = false\n"),
    ]);
    expect(r.indent).toEqual({ tabs: true, size: 2 });
    expect(r.eol).toBe("crlf");
    expect(r.trim).toBeUndefined();
    expect(r.sources).toEqual(["p/.editorconfig", ".editorconfig"]);
  });

  it("read tab widths, charsets, flags and unset, in any case", () => {
    const r = rulesFor([
      file(".editorconfig", "a.c", "[*]\nINDENT_STYLE = Tab\nindent_size = tab\ntab_width = 8\ncharset = utf-8-bom\ntrim_trailing_whitespace = true\ninsert_final_newline = false\nend_of_line = lf\n[*.c]\nend_of_line = unset\n"),
    ]);
    expect(r).toEqual({
      indent: { tabs: true, size: 8 },
      eol: undefined,
      charset: { encoding: "UTF-8", bom: true },
      trim: true,
      finalNewline: false,
      sources: [".editorconfig"],
    });
  });

  it("list only the files that say something about this one", () => {
    const r = rulesFor([file(".editorconfig", "a.py", "root = true\n[*.js]\nindent_size = 2\n")]);
    expect(r.sources).toEqual([]);
    expect(r.indent).toEqual({ tabs: undefined, size: undefined });
  });
});

describe("open code files", () => {
  let view: EditorView;
  const internals = app as unknown as { reloadFromDisk(): Promise<void> };

  beforeEach(async () => {
    app.attachView((view = new EditorView({ parent: document.body })));
    await api.writeNote("proj/.editorconfig", "[*.py]\nindent_style = tab\nindent_size = 8\n");
    await api.writeNote("proj/a.py", "def f():\n    pass\n");
  });

  afterEach(async () => {
    app.setUseEditorConfig(true);
    for (const p of [...app.tabs]) await app.close(p, { save: false });
    await api.writeNote(".editorconfig", "");
    view.destroy();
  });

  it("indent as .editorconfig says, until picked by hand, and offer to open it", async () => {
    await app.open("proj/a.py", { newTab: true });
    await vi.waitFor(() => expect(app.indent).toEqual({ tabs: true, size: 8 }));
    expect(app.indentRuled).toBe(true);
    expect(app.rulesNow?.sources).toEqual(["proj/.editorconfig"]);
    const open = (indentMenu(app.indent!).at(-1) as MenuItem);
    expect(open.label).toBe("Open .editorconfig");

    app.setFileIndent({ tabs: false, size: 2 });
    expect(app.indentRuled).toBe(false);
    // A picked indent stays when the rules are read again.
    await internals.reloadFromDisk();
    await vi.waitFor(() => expect(app.rulesNow).not.toBeNull());
    expect(app.indent).toEqual({ tabs: false, size: 2 });

    open.action!();
    await vi.waitFor(() => expect(app.active).toBe("proj/.editorconfig"));
  });

  it("go back to the file's own indent when the setting is off", async () => {
    await app.open("proj/a.py", { newTab: true });
    await vi.waitFor(() => expect(app.indentRuled).toBe(true));
    app.setUseEditorConfig(false);
    await vi.waitFor(() => expect(app.indent).toEqual({ tabs: false, size: 4 }));
    expect(app.indentRuled).toBe(false);
    expect(app.rulesNow).toBeNull();
  });

  it("save trimmed, line endings and final newline as it says", async () => {
    await api.writeNote(".editorconfig", "root = true\n[*]\nend_of_line = lf\ntrim_trailing_whitespace = true\ninsert_final_newline = false\n");
    await app.open("proj/a.py", { newTab: true });
    await vi.waitFor(() => expect(app.rulesNow?.sources).toEqual(["proj/.editorconfig", ".editorconfig"]));
    view.dispatch({ changes: { from: view.state.doc.length, insert: "x = 1   \n\n" }, selection: { anchor: 0 } });
    await app.saveNow();
    expect(await api.readNote("proj/a.py")).toBe("def f():\n    pass\nx = 1");
    expect((await api.fileFormat("proj/a.py")).eol).toBe("lf");
    expect(app.format?.eol).toBe("lf");
  });

  it("follow an .editorconfig saved in Jotsy", async () => {
    await app.open("proj/a.py", { newTab: true });
    await vi.waitFor(() => expect(app.indent?.size).toBe(8));
    await app.open("proj/.editorconfig", { newTab: true });
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: "[*.py]\nindent_style = space\nindent_size = 2\n" } });
    await app.saveNow();
    await app.open("proj/a.py");
    await vi.waitFor(() => expect(app.indent).toEqual({ tabs: false, size: 2 }));
  });
});
