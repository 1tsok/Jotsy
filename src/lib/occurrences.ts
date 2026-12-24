// Same words in code files: quietly for the word at the cursor, clearly for selected text.

import { CharCategory, type EditorState, type Extension, type Range } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import { SearchCursor } from "@codemirror/search";

const MAX_LENGTH = 200;
const MAX_MATCHES = 1000;

/** Whether no word goes on past `from` or `to`. */
function endsAtWords(state: EditorState, from: number, to: number): boolean {
  const kind = state.charCategorizer(from);
  const isWord = (a: number, b: number) => kind(state.sliceDoc(a, b)) === CharCategory.Word;
  return !(from > 0 && isWord(from - 1, from)) && !(to < state.doc.length && isWord(to, to + 1));
}

/** What to look for: the selected text, or the word at the cursor (`quiet`). */
export function wanted(state: EditorState): { text: string; words: boolean; quiet: boolean } | null {
  const { main, ranges } = state.selection;
  if (main.empty) {
    const word = ranges.length === 1 ? state.wordAt(main.head) : null;
    if (!word || word.to - word.from > MAX_LENGTH) return null;
    return { text: state.sliceDoc(word.from, word.to), words: true, quiet: true };
  }
  if (main.to - main.from > MAX_LENGTH) return null;
  const text = state.sliceDoc(main.from, main.to);
  // Several cursors on the same text, as Ctrl+D makes: the rest of it stays marked.
  if (ranges.some((r) => state.sliceDoc(r.from, r.to) !== text)) return null;
  // A whole word is looked for as one: "load" isn't in "reload".
  const word = state.wordAt(main.from);
  if (word && word.from === main.from && word.to === main.to) return { text, words: true, quiet: false };
  // Any other text as it is, but not a lone sign or a stretch of spaces.
  return text.trim().length > 1 ? { text, words: false, quiet: false } : null;
}

const quietMark = Decoration.mark({ class: "cm-same-word" });
const clearMark = Decoration.mark({ class: "cm-same-text" });

function find(view: EditorView): DecorationSet {
  const { state } = view;
  const want = wanted(state);
  if (!want) return Decoration.none;
  const found: Range<Decoration>[] = [];
  let others = 0;
  for (const part of view.visibleRanges) {
    const cursor = new SearchCursor(state.doc, want.text, part.from, part.to);
    while (found.length < MAX_MATCHES && !cursor.next().done) {
      const { from, to } = cursor.value;
      if (want.words && !endsAtWords(state, from, to)) continue;
      const own = state.selection.ranges.some((r) => (r.empty ? from <= r.from && to >= r.to : from < r.to && to > r.from));
      // The selection has its own color; the word at the cursor is marked with the rest.
      if (own && !want.quiet) continue;
      if (!own) others++;
      found.push((want.quiet ? quietMark : clearMark).range(from, to));
    }
  }
  // A word that's nowhere else in view isn't marked.
  return others ? Decoration.set(found) : Decoration.none;
}

// As in VS Code: gray for the word at the cursor, the selection's own color for selected text.
const occurrenceLook = EditorView.baseTheme({
  // Only in the pane the cursor is in.
  "&.cm-focused .cm-same-word": { backgroundColor: "color-mix(in srgb, var(--text-1) 13%, transparent)", borderRadius: "2px" },
  ".cm-same-text": {
    backgroundColor: "color-mix(in srgb, var(--accent) 28%, transparent)",
    outline: "1px solid color-mix(in srgb, var(--accent) 60%, transparent)",
    outlineOffset: "-1px",
    borderRadius: "2px",
  },
  // A search hit keeps its color.
  ".cm-searchMatch .cm-same-word, .cm-searchMatch .cm-same-text": { backgroundColor: "transparent" },
});

/** For code files. */
export const occurrences: Extension = [
  ViewPlugin.fromClass(
    class {
      marks: DecorationSet;
      constructor(view: EditorView) {
        this.marks = find(view);
      }
      update(u: ViewUpdate) {
        if (u.selectionSet || u.docChanged || u.viewportChanged) this.marks = find(u.view);
      }
    },
    { decorations: (p) => p.marks },
  ),
  occurrenceLook,
];
