import { describe, expect, it } from "vitest";
import { EditorView } from "@codemirror/view";
import { EditorState } from "@codemirror/state";
import { calloutKind, setCalloutType, CALLOUT_KINDS, CALLOUT_COLORS } from "./livemarks";
import { createState } from "./editor";
import { CompletionContext, completionStatus, type Completion } from "@codemirror/autocomplete";
import { calloutTypes } from "./calloutcomplete";

function changed(doc: string, type: string): string {
  const view = new EditorView({ state: EditorState.create({ doc }), parent: document.body });
  setCalloutType(view, 0, type);
  const out = view.state.doc.toString();
  view.destroy();
  return out;
}

describe("code language guessing", () => {
  it("survives a change that isn't the user's between two edits", () => {
    const view = new EditorView({ state: createState("```\nabc\n```\nmore text", { onChange() {}, onCursor() {} }), parent: document.body });
    const errors: unknown[] = [];
    const onError = console.error;
    console.error = (...a: unknown[]) => errors.push(a);
    try {
      view.dispatch({ changes: { from: 20, insert: "!" }, userEvent: "input.type" });
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: "short" } });
      view.dispatch({ changes: { from: 4, to: 5 }, userEvent: "delete.forward" });
    } finally {
      console.error = onError;
      view.destroy();
    }
    expect(errors).toEqual([]);
  });
});

describe("callout types", () => {
  it("maps aliases and case to their kind", () => {
    expect(calloutKind("HINT").type).toBe("tip");
    expect(calloutKind("bug").type).toBe("danger");
    expect(calloutKind("Warning").type).toBe("warning");
  });
  it("treats an unknown type as a note", () => {
    expect(calloutKind("foo").type).toBe("note");
  });
  it("gives every kind a known color", () => {
    for (const k of CALLOUT_KINDS) expect(CALLOUT_COLORS[k.color]).toBeTruthy();
  });
  it("changes only the type, keeping title, fold sign and body", () => {
    expect(changed("> [!tip] Lighting note\n> Rim light", "warning")).toBe("> [!warning] Lighting note\n> Rim light");
    expect(changed("> [!note]- Folded\n> x", "quote")).toBe("> [!quote]- Folded\n> x");
    expect(changed("  >  [!Info]", "success")).toBe("  >  [!success]");
  });
  it("leaves a line that is not a callout alone", () => {
    expect(changed("> just a quote", "tip")).toBe("> just a quote");
  });
});

/** The suggestions at "|" in `doc`. */
function suggest(doc: string) {
  const state = EditorState.create({ doc: doc.replace("|", "") });
  return calloutTypes(new CompletionContext(state, doc.indexOf("|"), false));
}

/** The document after picking `type` at "|". */
function pick(doc: string, type: string): string {
  const at = doc.indexOf("|");
  const view = new EditorView({ state: EditorState.create({ doc: doc.replace("|", "") }), parent: document.body });
  view.dispatch({ selection: { anchor: at } });
  const res = calloutTypes(new CompletionContext(view.state, at, false))!;
  const opt = res.options.find((o) => o.label === type)!;
  (opt.apply as (v: EditorView, c: Completion, f: number, t: number) => void)(view, opt, res.from, res.to ?? at);
  const doc2 = view.state.doc.toString();
  const head = view.state.selection.main.head;
  view.destroy();
  return doc2.slice(0, head) + "|" + doc2.slice(head);
}

describe("callout type autocomplete", () => {
  it("lists every type right after [!", () => {
    expect(suggest("> [!|")!.options.map((o) => o.label)).toEqual(CALLOUT_KINDS.map((k) => k.type));
  });
  it("narrows by what was typed, aliases included", () => {
    expect(suggest("> [!wa|")!.options.map((o) => o.label)).toEqual(["warning"]);
    const caut = suggest("> [!caut|")!.options;
    expect(caut.map((o) => [o.label, o.detail])).toEqual([["warning", "caution"]]);
  });
  it("stays quiet outside a callout opener", () => {
    expect(suggest("[!|")).toBeNull();
    expect(suggest("> text [!|")).toBeNull();
    expect(suggest("> [!zzz|")).toBeNull();
  });
  it("writes the type, the bracket and a space", () => {
    expect(pick("> [!wa|", "warning")).toBe("> [!warning] |");
  });
  it("opens after deleting back to [!, not after other deletes", async () => {
    const view = new EditorView({ state: createState("> [!tip] Lighting\ntext", { onChange() {}, onCursor() {} }), parent: document.body });
    try {
      view.dispatch({ changes: { from: 4, to: 7 }, selection: { anchor: 4 }, userEvent: "delete.backward" });
      await Promise.resolve();
      expect(completionStatus(view.state)).not.toBeNull();
      const plain = new EditorView({ state: createState("some text", { onChange() {}, onCursor() {} }), parent: document.body });
      plain.dispatch({ changes: { from: 8, to: 9 }, userEvent: "delete.backward" });
      await Promise.resolve();
      expect(completionStatus(plain.state)).toBeNull();
      plain.destroy();
    } finally {
      view.destroy();
    }
  });
  it("replaces an old type and keeps the title", () => {
    expect(pick("> [!ti|ps] Lighting", "tip")).toBe("> [!tip] |Lighting");
  });
});