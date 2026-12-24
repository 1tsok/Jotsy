// The brackets around the cursor in code files, as in VS Code. Next to a bracket CodeMirror's
// own bracketMatching marks the pair; this marks the closest pair the cursor is inside.

import { type EditorState, type Extension } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import { matchBrackets, syntaxTree } from "@codemirror/language";

/** How far to look, in characters: brackets farther than this are off the screen anyway. */
const MAX_SCAN = 20000;
const conf = { maxScanDistance: MAX_SCAN };

/** Whether the bracket at `pos` is part of a string or comment that the cursor isn't in. */
function inOtherText(state: EditorState, pos: number, head: number): boolean {
  for (let n: ReturnType<ReturnType<typeof syntaxTree>["resolveInner"]> | null = syntaxTree(state).resolveInner(pos, 1); n; n = n.parent)
    if (/string|comment|regexp/i.test(n.name)) return head <= n.from || head >= n.to;
  return false;
}

/** The positions of the closest pair of brackets around `head`; null when there's none, or `head` is next to a bracket. */
export function bracketsAround(state: EditorState, head: number): { open: number; close: number } | null {
  const start = Math.max(0, head - MAX_SCAN);
  const before = state.sliceDoc(start, head);
  if (/[()[\]{}]/.test(before.slice(-1) + state.sliceDoc(head, head + 1))) return null;
  for (let i = before.length - 1; i >= 0; i--) {
    const c = before[i];
    const pos = start + i;
    if (")]}".includes(c)) {
      if (inOtherText(state, pos, head)) continue;
      // A pair that ends before the cursor: over it at once.
      const m = matchBrackets(state, pos + 1, -1, conf);
      if (m?.matched && m.end) i = m.end.from - start;
    } else if ("([{".includes(c)) {
      if (inOtherText(state, pos, head)) continue;
      const m = matchBrackets(state, pos, 1, conf);
      if (m?.matched && m.end && m.end.from >= head) return { open: pos, close: m.end.from };
    }
  }
  return null;
}

const mark = Decoration.mark({ class: "cm-matchingBracket" });

function find(state: EditorState): DecorationSet {
  const { main, ranges } = state.selection;
  const pair = main.empty && ranges.length === 1 ? bracketsAround(state, main.head) : null;
  return pair ? Decoration.set([mark.range(pair.open, pair.open + 1), mark.range(pair.close, pair.close + 1)]) : Decoration.none;
}

/** For code files, next to bracketMatching(). */
export const enclosingBrackets: Extension = ViewPlugin.fromClass(
  class {
    marks: DecorationSet;
    constructor(view: EditorView) {
      this.marks = find(view.state);
    }
    update(u: ViewUpdate) {
      // Also when more of the file is parsed: only then are strings and comments known.
      if (u.docChanged || u.selectionSet || syntaxTree(u.startState) !== syntaxTree(u.state)) this.marks = find(u.state);
    }
  },
  { decorations: (p) => p.marks },
);
