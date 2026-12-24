// The brackets around the cursor in code files, as in VS Code. Next to a bracket CodeMirror's
// own bracketMatching marks the pair; this marks the closest pair the cursor is inside.
// Brackets without a pair are red.

import { type EditorState, type Extension } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import { ensureSyntaxTree, language, matchBrackets, syntaxTree } from "@codemirror/language";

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

// ---------- Brackets without a pair ----------

/** Bigger files aren't checked. */
const MAX_CHECKED = 300_000;
/** Checked this long after typing stops, so a bracket about to be closed doesn't flash. */
const CHECK_DELAY_MS = 400;
/** Text rather than code: a bracket here needs no pair. */
const TEXT_NODE = /string|comment|regexp|char|literal|rune|heredoc|attributevalue|textblock|^text$/i;
/** Languages where a lone bracket is right (a shell's `case x)`) or most of the file is text. */
const NOT_CHECKED = new Set(["Shell", "Dockerfile", "LaTeX", "sTeX", "Diff", "Properties files", "HTTP", "Markdown", "Textile"]);
export const checksBrackets = (language: string) => !NOT_CHECKED.has(language);

/** Where the brackets without a pair are; null while the file isn't parsed yet. */
export function loneBrackets(state: EditorState, budget = 50): number[] | null {
  const tree = ensureSyntaxTree(state, state.doc.length, budget);
  if (!tree) return null;
  const skip: { from: number; to: number }[] = [];
  tree.iterate({
    enter(n) {
      if (n.type.isTop || !TEXT_NODE.test(n.name)) return;
      skip.push({ from: n.from, to: n.to });
      return false;
    },
  });
  const lone: number[] = [];
  const open: { char: string; pos: number }[] = [];
  let s = 0;
  for (const m of state.doc.toString().matchAll(/[()[\]{}]/g)) {
    const pos = m.index;
    while (s < skip.length && skip[s].to <= pos) s++;
    if (s < skip.length && skip[s].from <= pos) continue;
    const i = "([{".indexOf(m[0]);
    if (i >= 0) {
      open.push({ char: ")]}"[i], pos });
      continue;
    }
    const pair = open.findLastIndex((o) => o.char === m[0]);
    if (pair < 0) lone.push(pos);
    // Those opened inside the pair were never closed.
    else lone.push(...open.splice(pair).slice(1).map((o) => o.pos));
  }
  return [...lone, ...open.map((o) => o.pos)].sort((a, b) => a - b);
}

const loneMark = Decoration.mark({ class: "cm-lone-bracket" });

/** For code files: brackets without a pair are red, wherever the cursor is. */
export const loneBracketMarks: Extension = [
  ViewPlugin.fromClass(
    class {
      marks: DecorationSet = Decoration.none;
      timer: ReturnType<typeof setTimeout> | undefined;
      constructor(readonly view: EditorView) {
        this.checkSoon();
      }
      update(u: ViewUpdate) {
        if (u.docChanged) this.marks = this.marks.map(u.changes);
        // The language may load after the file opens.
        if (u.docChanged || u.startState.facet(language) !== u.state.facet(language)) this.checkSoon();
      }
      checkSoon() {
        clearTimeout(this.timer);
        this.timer = setTimeout(() => this.check(), CHECK_DELAY_MS);
      }
      check() {
        const { state } = this.view;
        if (!state.facet(language)) return;
        const lone = state.doc.length > MAX_CHECKED ? [] : loneBrackets(state);
        // Parsing goes on from where it stopped.
        if (!lone) return this.checkSoon();
        const next = Decoration.set(lone.map((pos) => loneMark.range(pos, pos + 1)));
        if (!next.size && !this.marks.size) return;
        this.marks = next;
        this.view.dispatch({});
      }
      destroy() {
        clearTimeout(this.timer);
      }
    },
    { decorations: (p) => p.marks },
  ),
  EditorView.baseTheme({
    ".cm-lone-bracket, .cm-lone-bracket *": { color: "var(--danger)" },
    ".cm-lone-bracket": { backgroundColor: "color-mix(in srgb, var(--danger) 25%, transparent)", borderRadius: "2px" },
  }),
];
