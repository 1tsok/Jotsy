// Line and case tools for code files, as in other text editors: sort, remove duplicate or
// empty lines, join lines, and change case. Each is one undo step.

import { EditorSelection, type EditorState, type StateCommand, type TransactionSpec } from "@codemirror/state";

/**
 * The lines a line tool works on: those the main selection touches, or the whole file when
 * nothing is selected. The empty line after a final line break isn't one of them.
 */
function targetLines(state: EditorState): { from: number; to: number; lines: string[] } {
  const doc = state.doc;
  const sel = state.selection.main;
  let first = 1;
  let last = doc.lines;
  if (!sel.empty) {
    first = doc.lineAt(sel.from).number;
    last = doc.lineAt(sel.to).number;
    // A selection ending at the start of a line (whole lines picked) leaves that line out.
    if (last > first && doc.line(last).from === sel.to) last--;
  } else if (last > 1 && doc.line(last).length === 0) last--;
  const lines: string[] = [];
  for (let n = first; n <= last; n++) lines.push(doc.line(n).text);
  return { from: doc.line(first).from, to: doc.line(last).to, lines };
}

/** Replaces the target lines with `out`, keeping them selected if they were. */
function replaceLines(state: EditorState, edit: (lines: string[]) => string[] | string): TransactionSpec | null {
  const { from, to, lines } = targetLines(state);
  const result = edit(lines);
  const insert = Array.isArray(result) ? result.join(state.lineBreak) : result;
  if (insert === state.sliceDoc(from, to)) return null;
  const sel = state.selection.main;
  return {
    changes: { from, to, insert },
    selection: sel.empty ? EditorSelection.cursor(Math.min(sel.head, from + insert.length)) : EditorSelection.range(from, from + insert.length),
    scrollIntoView: true,
    userEvent: "input.lines",
  };
}

const lineCommand =
  (edit: (lines: string[]) => string[] | string): StateCommand =>
  ({ state, dispatch }) => {
    const spec = replaceLines(state, edit);
    if (spec) dispatch(state.update(spec));
    return true;
  };

// Natural order, as people read it: "file2" before "file10", case only to break ties.
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
const byText = (a: string, b: string) => collator.compare(a, b) || (a < b ? -1 : a > b ? 1 : 0);

export const sortLinesAsc = lineCommand((lines) => [...lines].sort(byText));
export const sortLinesDesc = lineCommand((lines) => [...lines].sort((a, b) => byText(b, a)));

/** Keeps the first of each repeated line, in place. */
export const removeDuplicateLines = lineCommand((lines) => {
  const seen = new Set<string>();
  return lines.filter((l) => !seen.has(l) && seen.add(l));
});

/** Removes lines that are empty or hold only spaces and tabs. */
export const removeEmptyLines = lineCommand((lines) => lines.filter((l) => l.trim() !== ""));

/**
 * Joins the selected lines into one, a space between them and their indentation dropped. With
 * nothing selected, joins the cursor's line with the next one.
 */
export const joinLines: StateCommand = ({ state, dispatch }) => {
  const doc = state.doc;
  const sel = state.selection.main;
  let from: number, to: number;
  if (sel.empty) {
    const line = doc.lineAt(sel.head);
    if (line.number === doc.lines) return true;
    from = line.from;
    to = doc.line(line.number + 1).to;
  } else {
    ({ from, to } = targetLines(state));
  }
  const parts = state.sliceDoc(from, to).split(/\r?\n/);
  const indent = /^[ \t]*/.exec(parts[0])![0];
  const insert = indent + parts.map((p) => p.trim()).filter(Boolean).join(" ");
  if (insert === state.sliceDoc(from, to)) return true;
  dispatch(
    state.update({
      changes: { from, to, insert },
      selection: sel.empty ? EditorSelection.cursor(from + insert.length) : EditorSelection.range(from, from + insert.length),
      scrollIntoView: true,
      userEvent: "input.lines",
    }),
  );
  return true;
};

export type Case = "upper" | "lower" | "title";

const toTitle = (s: string) =>
  s.toLowerCase().replace(/(^|[^\p{L}\p{M}\p{N}'’])(\p{L})/gu, (_, before: string, letter: string) => before + letter.toUpperCase());

const recase = (s: string, kind: Case) => (kind === "upper" ? s.toUpperCase() : kind === "lower" ? s.toLowerCase() : toTitle(s));

/** Changes the case of each selection, or of the word at each cursor. */
export const changeCase =
  (kind: Case): StateCommand =>
  ({ state, dispatch }) => {
    let changed = false;
    const tr = state.changeByRange((range) => {
      const r = range.empty ? state.wordAt(range.head) : range;
      if (!r) return { range };
      const text = state.sliceDoc(r.from, r.to);
      const out = recase(text, kind);
      if (out === text) return { range };
      changed = true;
      // The text keeps its length in nearly every language; when it doesn't (German ß → SS),
      // the selection covers the new text.
      return {
        changes: { from: r.from, to: r.to, insert: out },
        range: range.empty ? EditorSelection.cursor(Math.min(range.head, r.from + out.length)) : EditorSelection.range(r.from, r.from + out.length),
      };
    });
    if (changed) dispatch(state.update(tr, { scrollIntoView: true, userEvent: "input.case" }));
    return true;
  };
