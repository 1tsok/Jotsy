// Files that aren't notes open as code: no Markdown preview, keys or menu items.

import { afterEach, describe, expect, it, vi } from "vitest";
import { EditorView, runScopeHandlers } from "@codemirror/view";
import { redo, undo } from "@codemirror/commands";
import { EditorSelection } from "@codemirror/state";
import { getIndentUnit, indentUnit, language } from "@codemirror/language";
import { createState } from "./editor";
import {
  chooseIndent,
  cleanUp,
  detectIndent,
  finalNewline,
  indentIn,
  isCode,
  refreshIndent,
  refreshMinimap,
  refreshNumbers,
  refreshWhitespace,
  reindent,
  trimTrailing,
  type FinalNewline,
} from "./codefile";
import { api, displayName, fileKind } from "./api";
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
    for (const k of ["b", "i", "e"]) expect(ctrl(k)).toBe(true);
    expect(view.state.doc.toString()).toBe(JSON_TEXT);
    // Ctrl+D selects the word, then its next match, as in code editors.
    expect(ctrl("d")).toBe(true);
    expect(view.state.selection.ranges.length).toBe(1);
    view.dispatch({ selection: { anchor: 6 } });
    expect(labels()).toEqual([
      "Cut", "Copy", "Paste", "Paste as plain text", "Select all", "-",
      "Trim trailing whitespace", "Follow file changes", "Toggle comment", "Lines", "Case", "Bookmarks", "Go to line…", "-", "Format JSON", "Minify JSON",
    ]);
  });

  it("indents the way the file does", () => {
    expect(detectIndent(JSON_TEXT)).toEqual({ tabs: false, size: 2 });
    expect(detectIndent("a:\n\tb\n", 4)).toEqual({ tabs: true, size: 4 });
    expect(detectIndent("/**\n * doc\n */\nf() {\n    x\n}")).toEqual({ tabs: false, size: 4 });
    expect(detectIndent("a\nb\n")).toBeNull();
    open("a.json");
    expect(getIndentUnit(view.state)).toBe(2);
    expect(indentIn(view.state)).toEqual({ tabs: false, size: 2 });
  });

  describe("indent settings", () => {
    afterEach(() => app.setIndentDefaults({ tabs: false, size: 4, detect: true }));

    it("uses the defaults for a file without indentation, or with detection off", () => {
      app.setIndentDefaults({ tabs: true, size: 8, detect: true });
      open("a.py", "x = 1\n");
      expect(indentIn(view.state)).toEqual({ tabs: true, size: 8 });
      expect(view.state.facet(indentUnit)).toBe("\t");
      app.setIndentDefaults({ tabs: false, size: 2, detect: false });
      open("a.json");
      expect(indentIn(view.state)).toEqual({ tabs: false, size: 2 });
    });

    it("leaves notes on tabs", () => {
      app.setIndentDefaults({ tabs: false, size: 2, detect: false });
      open("a.md", "- a\n");
      expect(indentIn(view.state)).toBeNull();
      expect(view.state.facet(indentUnit)).toBe("\t");
    });

    it("follows changed defaults unless the file's indent was picked", () => {
      app.setIndentDefaults({ detect: false });
      open("a.py", "x = 1\n");
      const refresh = () => {
        const e = refreshIndent(view.state);
        if (e) view.dispatch({ effects: e });
      };
      app.setIndentDefaults({ size: 2 });
      refresh();
      expect(indentIn(view.state)).toEqual({ tabs: false, size: 2 });
      view.dispatch({ effects: chooseIndent({ tabs: true, size: 4 }) });
      app.setIndentDefaults({ size: 8 });
      refresh();
      expect(indentIn(view.state)).toEqual({ tabs: true, size: 4 });
    });

    it("converts indentation level by level, keeping alignment spaces", () => {
      const text = "a {\n  b {\n    c\n  }\n  /**\n   * d\n   */\n}\n";
      open("a.js", text);
      const to = (i: { tabs: boolean; size: number }) => {
        view.dispatch({ changes: reindent(view.state, i), effects: chooseIndent(i) });
        return view.state.doc.toString();
      };
      expect(to({ tabs: true, size: 4 })).toBe("a {\n\tb {\n\t\tc\n\t}\n\t/**\n\t * d\n\t */\n}\n");
      expect(to({ tabs: false, size: 4 })).toBe("a {\n    b {\n        c\n    }\n    /**\n     * d\n     */\n}\n");
      expect(to({ tabs: false, size: 2 })).toBe(text);
    });

    it("undoes a conversion together with its indent, and redoes both", () => {
      const text = "a {\n  b\n}\n";
      open("a.js", text);
      const tabs = { tabs: true, size: 2 };
      view.dispatch({ changes: reindent(view.state, tabs), effects: chooseIndent(tabs) });
      expect(indentIn(view.state)).toEqual(tabs);
      undo(view);
      expect(view.state.doc.toString()).toBe(text);
      expect(indentIn(view.state)).toEqual({ tabs: false, size: 2 });
      redo(view);
      expect(view.state.doc.toString()).toBe("a {\n\tb\n}\n");
      expect(indentIn(view.state)).toEqual(tabs);
    });
  });

  describe("Tab key", () => {
    afterEach(() => app.setIndentDefaults({ tabs: false, size: 4, detect: true }));
    const tab = (shift = false) =>
      runScopeHandlers(view, new KeyboardEvent("keydown", { key: "Tab", code: "Tab", shiftKey: shift, cancelable: true }), "editor");
    const at = (pos: number | { anchor: number; head?: number }[]) =>
      view.dispatch({ selection: typeof pos === "number" ? { anchor: pos } : EditorSelection.create(pos.map((r) => EditorSelection.range(r.anchor, r.head ?? r.anchor))) });

    it("inserts spaces at the cursor up to the next indent stop", () => {
      app.setIndentDefaults({ tabs: false, size: 4, detect: false });
      open("a.py", "x = 1 # a\n");
      at(5);
      expect(tab()).toBe(true);
      expect(view.state.doc.toString()).toBe("x = 1    # a\n");
      expect(view.state.selection.main.head).toBe(8);
      tab();
      expect(view.state.doc.toString()).toBe("x = 1        # a\n");
    });

    it("inserts a tab at the cursor in a file indented with tabs", () => {
      open("a.js", "f() {\n\ta;b\n}\n");
      at(9);
      tab();
      expect(view.state.doc.toString()).toBe("f() {\n\ta;\tb\n}\n");
    });

    it("still indents and outdents selected lines, and leaves notes as they were", () => {
      open("a.py", "a\nb\n");
      at([{ anchor: 0, head: 3 }]);
      tab();
      expect(view.state.doc.toString()).toBe("    a\n    b\n");
      tab(true);
      expect(view.state.doc.toString()).toBe("a\nb\n");
      view.destroy();
      open("a.md", "text more\n");
      at(4);
      tab();
      expect(view.state.doc.toString()).toBe("\ttext more\n");
    });
  });

  describe("trailing whitespace", () => {
    const TEXT = "a = 1  \n\tb\t\n   \nc\n";
    const trimmed = (keep = false) => view.state.update({ changes: trimTrailing(view.state, keep) }).state.doc.toString();

    it("trims line ends, but not the cursor's line when asked to keep it", () => {
      open("a.py", TEXT);
      expect(trimmed()).toBe("a = 1\n\tb\n\nc\n");
      view.dispatch({ selection: { anchor: 6 } });
      expect(trimmed(true)).toBe("a = 1  \n\tb\n\nc\n");
    });

    it("leaves notes alone, where two spaces end a line", () => {
      open("a.md", "line  \nnext\n");
      expect(trimTrailing(view.state)).toEqual([]);
    });

    it("trims from the menu in one undo step, and has nothing to trim after", () => {
      open("a.py", TEXT);
      const item = () => editorMenu(view).find((i) => i !== "sep" && i.label === "Trim trailing whitespace") as { disabled?: boolean; action: () => void };
      expect(item().disabled).toBe(false);
      item().action();
      expect(view.state.doc.toString()).toBe("a = 1\n\tb\n\nc\n");
      expect(item().disabled).toBe(true);
      undo(view);
      expect(view.state.doc.toString()).toBe(TEXT);
    });
  });

  describe("final newline", () => {
    const ended = (doc: string, mode: FinalNewline, cursor?: number, path = "a.py") => {
      open(path, doc);
      if (cursor !== undefined) view.dispatch({ selection: { anchor: cursor } });
      const change = finalNewline(view.state, mode, cursor !== undefined);
      return change ? view.state.update({ changes: change }).state.doc.toString() : doc;
    };

    it("adds a missing line break, or keeps exactly one", () => {
      expect(ended("a", "add")).toBe("a\n");
      expect(ended("a\n\n\n", "add")).toBe("a\n\n\n");
      expect(ended("a", "one")).toBe("a\n");
      expect(ended("a\n", "one")).toBe("a\n");
      expect(ended("a  \n\n \t\n\n", "one")).toBe("a  \n");
      expect(ended("a\n\n", "off")).toBe("a\n\n");
    });

    it("leaves empty files, notes, and blank lines being typed in", () => {
      expect(ended("", "one")).toBe("");
      expect(ended("\n\n", "one")).toBe("\n\n");
      expect(ended("- a", "add", undefined, "a.md")).toBe("- a");
      expect(ended("a\n\n\n", "one", 4)).toBe("a\n\n\n");
      expect(ended("a\n\n\n", "one", 1)).toBe("a\n");
    });

    it("cleans up with trimming as one undo step", () => {
      open("a.py", "a  \nb \n\n\n");
      view.dispatch({ changes: cleanUp(view.state, { trim: true, newline: "one" })! });
      expect(view.state.doc.toString()).toBe("a\nb\n");
      undo(view);
      expect(view.state.doc.toString()).toBe("a  \nb \n\n\n");
      expect(cleanUp(view.state, { trim: false, newline: "off" })).toBeNull();
    });
  });

  describe("whitespace", () => {
    afterEach(() => app.setWhitespace("off"));
    const marks = () =>
      ["cm-highlightSpace", "cm-highlightTab", "cm-trailingSpace"].filter((c) => view.contentDOM.querySelector("." + c));
    const TEXT = "a = 1  \n\tb\n";

    it("shows none, trailing or all of it in code", () => {
      open("a.py", TEXT);
      expect(marks()).toEqual([]);
      for (const [mode, shown] of [["trailing", ["cm-trailingSpace"]], ["all", ["cm-highlightSpace", "cm-highlightTab", "cm-trailingSpace"]], ["off", []]] as const) {
        app.setWhitespace(mode);
        view.dispatch({ effects: refreshWhitespace(view.state)! });
        expect(marks()).toEqual(shown);
      }
    });

    it("shows only the selected spaces and tabs in selection mode", () => {
      app.setWhitespace("selection");
      open("a.py", "a = 1\n\tb = 2\n");
      expect(marks()).toEqual([]);
      view.dispatch({ selection: { anchor: 6, head: 10 } });
      const spaces = view.contentDOM.querySelectorAll(".cm-highlightSpace").length;
      expect([marks(), spaces]).toEqual([["cm-highlightSpace", "cm-highlightTab"], 1]);
      view.dispatch({ selection: { anchor: 0 } });
      expect(marks()).toEqual([]);
    });

    it("opens code with the setting on, and leaves notes alone", () => {
      app.setWhitespace("all");
      open("a.py", TEXT);
      expect(marks()).toContain("cm-highlightTab");
      view.destroy();
      open("a.md", "- a  \n\tb\n");
      expect(marks()).toEqual([]);
      expect(refreshWhitespace(view.state)).toBeNull();
    });

    it("shows all of it with the hotkey, then goes back to the setting", () => {
      for (const setting of ["off", "trailing", "selection"] as const) {
        app.setWhitespace(setting);
        app.toggleWhitespace();
        expect(app.whitespace).toBe("all");
        app.toggleWhitespace();
        expect(app.whitespace).toBe(setting);
      }
      // Set to "all" in Settings: the hotkey goes to the default, dots in the selection.
      app.setWhitespace("all");
      app.toggleWhitespace();
      expect(app.whitespace).toBe("selection");
      app.toggleWhitespace();
      expect(app.whitespace).toBe("all");
    });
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
    const copy = vi.spyOn(api, "copyToVault").mockResolvedValue("test.md");
    await app.copyToVault(path);
    copy.mockRestore();
    expect(app.active).toBe("test.md");
    expect(isCode(view.state)).toBe(false);
  });
});

it("gives code a darker background, but not plain text or notes", () => {
  const background = (path: string) => {
    open(path, "x\n");
    const color = getComputedStyle(view.dom).backgroundColor;
    view.destroy();
    return color;
  };
  document.documentElement.style.setProperty("--bg-code", "rgb(1, 1, 1)");
  document.documentElement.style.setProperty("--bg-editor", "rgb(2, 2, 2)");
  const [py, json, txt, log, md] = ["a.py", "a.json", "p.txt", "a.log", "a.md"].map(background);
  expect(json).toBe(py);
  expect([txt, log]).toEqual([md, md]);
  expect(py).not.toBe(md);
});

it("shows line numbers, folding and the minimap for code, not for plain text", () => {
  const parts = () => [".cm-lineNumbers", ".cm-foldGutter", ".cm-minimap"].map((s) => !!view.dom.querySelector(s));
  open("a.py", "x\n");
  expect(parts()).toEqual([true, true, true]);
  view.destroy();
  open("p.txt", "x\n");
  expect(parts()).toEqual([false, false, false]);
  // Changing the settings with the file open doesn't bring them back.
  expect([refreshNumbers(view.state), refreshMinimap(view.state)]).toEqual([null, null]);
});

it("shows a .txt file as written, not as Markdown", () => {
  open("ext:C:\\old\\p.txt", "connect to server\n-----\n**b**");
  expect(isCode(view.state)).toBe(true);
  expect(view.contentDOM.textContent).toBe("connect to server-----**b**");
  expect(fileKind("p.txt")).toBe("Plain text");
  expect(["a/p.txt", "a/Notes.md", "ext:C:\\x\\tool.py"].map(displayName)).toEqual(["p.txt", "Notes", "tool.py"]);
});

it("leaves notes as they were", () => {
  open("a.md", "**b**");
  expect(isCode(view.state)).toBe(false);
  expect(view.contentDOM.textContent).toBe("b");
  expect(labels()).toContain("Format");
});
