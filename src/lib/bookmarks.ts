// Bookmarks in code files: marked lines with an icon in the left margin. Ctrl+F2 or a click in
// the margin sets one, F2 and Shift+F2 go between them. The app keeps them per file.

import { EditorSelection, RangeSet, StateEffect, StateField, type ChangeDesc, type EditorState, type Extension, type Text } from "@codemirror/state";
import { EditorView, GutterMarker, gutter, type Command } from "@codemirror/view";

/** Marks exactly these lines (1-based). */
export const setBookmarks = StateEffect.define<readonly number[]>();

/** The lines' starts, for lines the document has; sorted, each once. */
const starts = (doc: Text, lines: readonly number[]): number[] =>
  [...new Set(lines)].filter((n) => Number.isInteger(n) && n >= 1 && n <= doc.lines).sort((a, b) => a - b).map((n) => doc.line(n).from);

/**
 * Bookmarks after an edit. They move with their line. Text replaced as a whole (reloaded from
 * disk, sorted, changed case) keeps them on the same line of the new text, and a deleted line
 * takes its bookmark with it.
 */
function mapped(old: readonly number[], before: Text, after: Text, changes: ChangeDesc): number[] {
  const lines: number[] = [];
  for (const from of old) {
    const line = before.lineAt(from);
    let to: number | null | undefined;
    changes.iterChangedRanges((fromA, toA, fromB, toB) => {
      const whole = fromA === 0 && toA === before.length;
      if (fromA === toA || fromA > line.from || !(toA > line.to || whole)) return;
      const n = after.lineAt(fromB).number + line.number - before.lineAt(fromA).number;
      to = fromB === toB || n > after.lineAt(toB).number ? null : n;
    });
    if (to === undefined) to = after.lineAt(changes.mapPos(line.from, 1)).number;
    if (to !== null) lines.push(to);
  }
  return starts(after, lines);
}

const field = StateField.define<readonly number[]>({
  create: () => [],
  update(marks, tr) {
    if (tr.docChanged && marks.length) marks = mapped(marks, tr.startState.doc, tr.state.doc, tr.changes);
    for (const e of tr.effects) if (e.is(setBookmarks)) marks = starts(tr.state.doc, e.value);
    return marks;
  },
});

/** The bookmarked lines, 1-based and in order; none in a note. */
export const bookmarkedLines = (state: EditorState): number[] =>
  (state.field(field, false) ?? []).map((from) => state.doc.lineAt(from).number);

function toggleLine(view: EditorView, line: number) {
  const now = bookmarkedLines(view.state);
  view.dispatch({ effects: setBookmarks.of(now.includes(line) ? now.filter((n) => n !== line) : [...now, line]) });
}

/** Bookmarks the cursor's line, or takes its bookmark off. */
export const toggleBookmark: Command = (view) => {
  toggleLine(view, view.state.doc.lineAt(view.state.selection.main.head).number);
  return true;
};

export const clearBookmarks: Command = (view) => {
  view.dispatch({ effects: setBookmarks.of([]) });
  return true;
};

/** To the next bookmark (1) or the previous one (-1), and around the file's ends. */
const step = (dir: 1 | -1): Command => (view) => {
  const { doc, selection } = view.state;
  const lines = bookmarkedLines(view.state);
  const at = doc.lineAt(selection.main.head).number;
  const to = dir > 0 ? (lines.find((n) => n > at) ?? lines[0]) : (lines.findLast((n) => n < at) ?? lines.at(-1));
  if (to !== undefined) {
    const pos = doc.line(to).from;
    view.dispatch({ selection: EditorSelection.cursor(pos), effects: EditorView.scrollIntoView(pos, { y: "center" }) });
  }
  return true;
};
export const nextBookmark = step(1);
export const prevBookmark = step(-1);

const marker = new (class extends GutterMarker {
  elementClass = "cm-bookmarked";
})();

// Lucide's bookmark, filled; a mask, so it takes the accent color.
const ICON = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Cpath d='m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z'/%3E%3C/svg%3E")`;

const bookmarkLook = EditorView.baseTheme({
  // The column is always there, so the text doesn't move when the first bookmark is set.
  ".cm-bookmarkGutter": { width: "18px", cursor: "pointer" },
  ".cm-bookmarkGutter .cm-gutterElement::before": {
    content: '""',
    display: "block",
    width: "12px",
    // As tall as one line, so the icon stays by the first row of a wrapped line.
    height: "calc(var(--fs-code) * var(--lh-code))",
    marginLeft: "5px",
    backgroundColor: "var(--accent)",
    mask: `${ICON} center / 12px no-repeat`,
    opacity: "0",
  },
  ".cm-bookmarkGutter .cm-gutterElement:hover::before": { opacity: "0.35" },
  ".cm-bookmarkGutter .cm-gutterElement.cm-bookmarked::before": { opacity: "1" },
});

/** For code files: the bookmarks and their margin, left of the line numbers. */
export const bookmarks: Extension = [
  field,
  gutter({
    class: "cm-bookmarkGutter",
    markers: (view) => RangeSet.of(view.state.field(field).map((from) => marker.range(from))),
    domEventHandlers: {
      mousedown(view, block, e) {
        if ((e as MouseEvent).button !== 0) return false;
        e.preventDefault();
        toggleLine(view, view.state.doc.lineAt(block.from).number);
        return true;
      },
    },
  }),
  bookmarkLook,
];

// ---------- Kept per file ----------

const KEY = "jotsy.bookmarks";
/** The files marked last stay; older ones are forgotten. */
const MAX_FILES = 200;

function load(): Record<string, number[]> {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    if (!saved || typeof saved !== "object") return {};
    return Object.fromEntries(Object.entries(saved).filter(([, lines]) => Array.isArray(lines)));
  } catch {
    return {};
  }
}

/** The lines bookmarked in the file at `path`. */
export const savedBookmarks = (path: string): number[] => load()[path] ?? [];

export function saveBookmarks(path: string, lines: readonly number[]) {
  const all = load();
  delete all[path];
  if (lines.length) all[path] = [...lines];
  localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(Object.entries(all).slice(-MAX_FILES))));
}

/** After a rename or move: `map` gives a file's new path. */
export function moveBookmarks(map: (path: string) => string) {
  const all = load();
  if (!Object.keys(all).some((p) => map(p) !== p)) return;
  localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(Object.entries(all).map(([p, lines]) => [map(p), lines]))));
}
