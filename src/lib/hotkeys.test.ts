// Changeable hotkeys: reading key presses, assigning, and running them in the editor.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EditorView, runScopeHandlers } from "@codemirror/view";
import { createState } from "./editor";
import { COMMANDS, COMMAND_IDS, comboOf, hotkeys } from "./hotkeys.svelte";

const key = (code: string, mods: KeyboardEventInit = {}, k = "") =>
  new KeyboardEvent("keydown", { code, key: k, bubbles: true, cancelable: true, ...mods });
const ctrl = { ctrlKey: true };

beforeEach(() => COMMAND_IDS.forEach((id) => hotkeys.clear(id)));
beforeEach(() => COMMAND_IDS.forEach((id) => hotkeys.reset(id)));

describe("comboOf", () => {
  it("reads keys by position, whatever the layout types", () => {
    expect(comboOf(key("KeyN", ctrl, "т"))).toBe("Ctrl+N");
    expect(comboOf(key("Comma", ctrl, "б"))).toBe("Ctrl+,");
    expect(comboOf(key("KeyS", { ctrlKey: true, shiftKey: true }))).toBe("Ctrl+Shift+S");
    expect(comboOf(key("F2"))).toBe("F2");
  });

  it("refuses typing, AltGr and editing keys", () => {
    expect(comboOf(key("KeyN"))).toBeNull();
    expect(comboOf(key("KeyN", { shiftKey: true }))).toBeNull();
    expect(comboOf(key("KeyU", { ctrlKey: true, altKey: true }, "ґ"))).toBeNull();
    expect(comboOf(key("Enter", ctrl))).toBeNull();
    expect(comboOf(key("Tab"))).toBeNull();
  });
});

describe("hotkeys", () => {
  it("has no combination on two commands by default", () => {
    // But for F2: with the cursor in code it goes to the next bookmark.
    const keys = COMMAND_IDS.filter((id) => id !== "nextBookmark").map((id) => COMMANDS[id].key).filter(Boolean);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("shares F2 between Rename and the next bookmark, by where the cursor is", () => {
    expect(hotkeys.command("F2")).toBe("rename");
    expect(hotkeys.command("F2", true)).toBe("nextBookmark");
    expect(hotkeys.assign("nextBookmark", "F4")).toBeNull();
    expect(hotkeys.command("F2", true)).toBe("rename");
    expect(hotkeys.reset("nextBookmark")).toBeNull();
    expect(hotkeys.assign("save", "F2")).toContain("already used");
  });

  it("assigns, clears and resets, storing only changes", () => {
    expect(hotkeys.assign("save", "Alt+S")).toBeNull();
    expect(hotkeys.command("Alt+S")).toBe("save");
    expect(hotkeys.isFreed("Ctrl+S")).toBe(true);
    expect(JSON.parse(localStorage.getItem("jotsy.hotkeys")!)).toEqual({ save: "Alt+S" });
    hotkeys.clear("save");
    expect(hotkeys.key("save")).toBe("");
    expect(hotkeys.reset("save")).toBeNull();
    expect(hotkeys.command("Ctrl+S")).toBe("save");
    expect(localStorage.getItem("jotsy.hotkeys")).toBe("{}");
  });

  it("resets all at once, even when commands swapped their defaults", () => {
    hotkeys.clear("bold");
    hotkeys.assign("italic", "Ctrl+B");
    hotkeys.assign("bold", "Ctrl+I");
    hotkeys.clear("save");
    hotkeys.resetAll();
    expect(COMMAND_IDS.filter((id) => hotkeys.isChanged(id))).toEqual([]);
    expect(localStorage.getItem("jotsy.hotkeys")).toBeNull();
  });

  it("refuses a combination that is taken or reserved", () => {
    expect(hotkeys.assign("save", "Ctrl+B")).toContain("Bold");
    expect(hotkeys.assign("save", "Ctrl+C")).toContain("Copy");
    expect(hotkeys.key("save")).toBe("Ctrl+S");
    // Its default went to another command meanwhile.
    hotkeys.clear("bold");
    hotkeys.assign("save", "Ctrl+B");
    expect(hotkeys.reset("bold")).toContain("“Save”");
  });
});

describe("in the editor", () => {
  let view: EditorView;
  afterEach(() => view.destroy());

  function bolded(e: KeyboardEvent) {
    view = new EditorView({ state: createState("word", { onChange() {}, onCursor() {} }), parent: document.body });
    view.dispatch({ selection: { anchor: 0, head: 4 } });
    runScopeHandlers(view, e, "editor");
    return view.state.doc.toString();
  }

  it("runs a command from its default keys", () => {
    expect(bolded(key("KeyB", ctrl, "b"))).toBe("**word**");
  });

  it("runs it from new keys, over CodeMirror's own binding there", () => {
    hotkeys.assign("bold", "Ctrl+]"); // CodeMirror: indent more
    expect(bolded(key("BracketRight", ctrl, "]"))).toBe("**word**");
  });

  it("no longer runs it from the old ones", () => {
    hotkeys.assign("bold", "Ctrl+]");
    expect(bolded(key("KeyB", ctrl, "b"))).toBe("word");
  });
});
