// Line and case tools: what they change, what they leave, and that each is one undo step.

import { describe, expect, it } from "vitest";
import { EditorSelection, EditorState, type StateCommand } from "@codemirror/state";
import { history, undo } from "@codemirror/commands";
import {
  changeCase,
  joinLines,
  removeDuplicateLines,
  removeEmptyLines,
  sortLinesAsc,
  sortLinesDesc,
} from "./lines";

/** Runs `cmd` on `doc` with the selection between the | marks (one | is a cursor). */
function run(cmd: StateCommand, doc: string) {
  const at = [...doc.matchAll(/\|/g)].map((m, i) => m.index! - i);
  const text = doc.replace(/\|/g, "");
  let state = EditorState.create({
    doc: text,
    selection: at.length === 0 ? undefined : EditorSelection.single(at[0], at[1] ?? at[0]),
    extensions: [history()],
  });
  cmd({ state, dispatch: (tr) => (state = tr.state) });
  const sel = state.selection.main;
  return { text: state.doc.toString(), sel: state.sliceDoc(sel.from, sel.to), state };
}

describe("line tools", () => {
  it("sort the whole file in natural order, keeping its last line break", () => {
    expect(run(sortLinesAsc, "b\nfile10\nA\nfile2\na\n").text).toBe("A\na\nb\nfile2\nfile10\n");
    expect(run(sortLinesDesc, "b\nc\na").text).toBe("c\nb\na");
  });

  it("sort only the selected lines, and keep them selected", () => {
    const r = run(sortLinesAsc, "z\n|c\nb\na\n|y\n");
    expect(r.text).toBe("z\na\nb\nc\ny\n");
    expect(r.sel).toBe("a\nb\nc");
  });

  it("remove repeated and empty lines", () => {
    expect(run(removeDuplicateLines, "a\nb\na\n\nb\n\nc\n").text).toBe("a\nb\n\nc\n");
    expect(run(removeEmptyLines, "a\n\n  \nb\n\t\nc\n").text).toBe("a\nb\nc\n");
  });

  it("join the selected lines, or the cursor's line with the next", () => {
    expect(run(joinLines, "|  one\n    two\n\n  three|\nfour").text).toBe("  one two three\nfour");
    expect(run(joinLines, "a|b\n   c\nd").text).toBe("ab c\nd");
    expect(run(joinLines, "a\nlast|").text).toBe("a\nlast");
  });

  it("are one undo step", () => {
    const { state } = run(sortLinesAsc, "c\nb\na");
    let s = state;
    undo({ state: s, dispatch: (tr) => (s = tr.state) });
    expect(s.doc.toString()).toBe("c\nb\na");
  });
});

describe("case", () => {
  it("changes the selection, or the word at the cursor", () => {
    expect(run(changeCase("upper"), "x = |hello world|;").text).toBe("x = HELLO WORLD;");
    expect(run(changeCase("lower"), "MAX_|SIZE = 1").text).toBe("max_size = 1");
    expect(run(changeCase("title"), "|the QUICK brown-fox, it's here|").text).toBe("The Quick Brown-Fox, It's Here");
    expect(run(changeCase("upper"), "|привіт світ|").text).toBe("ПРИВІТ СВІТ");
  });

  it("keeps the selection on the changed text", () => {
    const r = run(changeCase("upper"), "a |straße| b");
    expect(r.text).toBe("a STRASSE b");
    expect(r.sel).toBe("STRASSE");
  });
});
