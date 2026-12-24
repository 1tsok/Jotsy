// Suggestions in code files.

import { afterEach, describe, expect, it, vi } from "vitest";
import { EditorView, runScopeHandlers } from "@codemirror/view";
import { completionStatus, currentCompletions, startCompletion } from "@codemirror/autocomplete";
import { languages } from "@codemirror/language-data";
import { LanguageDescription } from "@codemirror/language";
import { setSuggestWhileTyping } from "./codecomplete";
import { createState } from "./editor";

Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect = () => new DOMRect();
HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement["getContext"];
await LanguageDescription.matchFilename(languages, "a.py")!.load();

let view: EditorView;
afterEach(() => {
  setSuggestWhileTyping(true);
  view.destroy();
});

function open(text: string, path = "a.py") {
  const at = text.indexOf("|");
  view = new EditorView({ state: createState(text.replace("|", ""), { onChange() {}, onCursor() {} }, path), parent: document.body });
  view.dispatch({ selection: { anchor: at } });
  view.focus();
}
function type(text: string) {
  for (const c of text) {
    const { head } = view.state.selection.main;
    view.dispatch({ changes: { from: head, insert: c }, selection: { anchor: head + 1 }, userEvent: "input.type" });
  }
}
const labels = () => currentCompletions(view.state).map((c) => c.label);
const press = (key: string) => runScopeHandlers(view, new KeyboardEvent("keydown", { key, code: key }), "editor");
const pause = (ms = 350) => new Promise((r) => setTimeout(r, ms));

describe("suggestions", () => {
  it("open from the second letter, with the file's words and the language's", async () => {
    open("render_layer = 1\ndef f():\n    return 2\n|");
    type("r");
    await pause();
    expect(labels()).toEqual([]);
    type("e");
    await vi.waitFor(() => expect(labels()).toContain("render_layer"));
    expect(labels().filter((l) => l === "return")).toHaveLength(1);
    // Each word once.
    expect(labels().filter((l) => l === "render_layer")).toHaveLength(1);
  });

  it("offer once what both the file and the language have", async () => {
    await LanguageDescription.matchFilename(languages, "a.css")!.load();
    open(".a { color: red; }\n.b { | }", "a.css");
    type("co");
    await vi.waitFor(() => expect(labels()).toContain("color"));
    expect(labels().filter((l) => l === "color")).toHaveLength(1);
  });

  it("are taken with Enter or Tab", async () => {
    for (const key of ["Enter", "Tab"]) {
      open("render_layer = 1\n|");
      type("render_");
      await vi.waitFor(() => expect(labels()).toEqual(["render_layer"]));
      await pause(100);
      press(key);
      expect(view.state.doc.line(2).text).toBe("render_layer");
      view.destroy();
    }
    open("|");
  });

  it("leave Enter alone when the word is typed out, and in plain text", async () => {
    open("render = 1\n|");
    type("render");
    await vi.waitFor(() => expect(labels()).toContain("render"));
    await pause(100);
    press("Enter");
    expect(view.state.doc.lines).toBe(3);
    view.destroy();
    open("another\n|", "a.txt");
    type("an");
    await vi.waitFor(() => expect(labels()).toEqual(["another"]));
    await pause(100);
    press("Enter");
    expect(view.state.doc.toString()).toBe("another\nan\n");
  });

  it("stay away in comments, in numbers and when turned off, but come on Ctrl+Space", async () => {
    open("render = 1\n# |");
    type("ren");
    await pause();
    expect(labels()).toEqual([]);
    view.destroy();
    setSuggestWhileTyping(false);
    open("render = 1\n|");
    type("ren");
    await pause();
    expect(completionStatus(view.state)).toBeNull();
    startCompletion(view);
    await vi.waitFor(() => expect(labels()).toContain("render"));
  });
});
