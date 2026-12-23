// Editing keys in code files that work as in VS Code, on top of CodeMirror's own
// (which already match it for moving, copying and deleting lines, comments and cursors).

import { EditorSelection, EditorState, Prec, type Extension, type Transaction } from "@codemirror/state";
import { EditorView, keymap, type Command } from "@codemirror/view";
import { selectLine } from "@codemirror/commands";
import { foldAll, unfoldAll } from "@codemirror/language";
import { selectNextOccurrence } from "@codemirror/search";

/**
 * Ctrl+K Ctrl+D: moves the last added match on to the next one, skipping this one. Matches are
 * found going down from the last one, so the last added is the last in the document.
 */
export const skipOccurrence: Command = (view) => {
  const { selection } = view.state;
  if (selection.main.empty) return selectNextOccurrence(view);
  let tr: Transaction | null = null;
  selectNextOccurrence({ state: view.state, dispatch: (t) => (tr = t) });
  if (!tr) return false;
  const next = (tr as Transaction).newSelection;
  const skipped = selection.ranges[selection.ranges.length - 1];
  const ranges = next.ranges.filter((r) => !(r.from === skipped.from && r.to === skipped.to));
  if (ranges.length === next.ranges.length) return false;
  // The match just found is the one the old selection didn't have; it becomes the main one.
  const added = ranges.find((r) => !selection.ranges.some((o) => o.from === r.from && o.to === r.to));
  if (!added) return false;
  view.dispatch({
    selection: EditorSelection.create(ranges, ranges.indexOf(added)),
    effects: EditorView.scrollIntoView(added.head, { y: "center" }),
    userEvent: "select.search",
  });
  return true;
};

/** Shift+Alt+I: a cursor at the end of every line the selection covers. */
export const cursorsAtLineEnds: Command = (view) => {
  const { state } = view;
  const ranges: ReturnType<typeof EditorSelection.cursor>[] = [];
  for (const r of state.selection.ranges) {
    if (r.empty) {
      ranges.push(EditorSelection.cursor(state.doc.lineAt(r.head).to));
      continue;
    }
    const first = state.doc.lineAt(r.from).number;
    // A selection ending at a line's start doesn't take that line.
    const last = state.doc.lineAt(r.to > r.from && state.doc.lineAt(r.to).from === r.to ? r.to - 1 : r.to).number;
    for (let n = first; n <= last; n++) ranges.push(EditorSelection.cursor(state.doc.line(n).to));
  }
  view.dispatch({ selection: EditorSelection.create(ranges, ranges.length - 1), userEvent: "select" });
  return true;
};

/** Ctrl+Shift+Enter: a new line above, indented like this one, without breaking this one. */
export const insertLineAbove: Command = (view) => {
  const { state } = view;
  const changes = state.changeByRange((r) => {
    const line = state.doc.lineAt(r.head);
    const indent = /^[\t ]*/.exec(line.text)![0];
    return {
      changes: { from: line.from, insert: indent + state.lineBreak },
      range: EditorSelection.cursor(line.from + indent.length),
    };
  });
  view.dispatch(state.update(changes, { scrollIntoView: true, userEvent: "input" }));
  return true;
};

/** Second keys after Ctrl+K. */
const CHORDS: Record<string, Command> = { KeyD: skipOccurrence, Digit0: foldAll, KeyJ: unfoldAll };

/** The editor waiting for a chord's second key, and since when. */
let pending: { view: EditorView; at: number } | null = null;
const waiting = (view: EditorView) => pending?.view === view && Date.now() - pending.at < 4000;
/** Whether the next key finishes a chord, so the window's hotkeys must leave it to the editor. */
export const chordPending = () => !!pending && pending.view.hasFocus && waiting(pending.view);

/**
 * Ctrl+K chords. Handled here, ahead of every keymap: CodeMirror runs Jotsy's hotkeys (Ctrl+D,
 * Ctrl+J) before a chord's second key would get its turn.
 */
function chords(): Extension {
  return Prec.highest(
    EditorView.domEventHandlers({
      keydown(e, view) {
        if (["Control", "Shift", "Alt", "Meta"].includes(e.key)) return false;
        const plainCtrl = e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey;
        if (waiting(view)) {
          pending = null;
          const run = plainCtrl ? CHORDS[e.code] : undefined;
          // As in VS Code, a key that finishes no chord is swallowed.
          run?.(view);
          e.preventDefault();
          return true;
        }
        pending = null;
        if (plainCtrl && e.code === "KeyK") {
          pending = { view, at: Date.now() };
          e.preventDefault();
          return true;
        }
        return false;
      },
    }),
  );
}

export const vscodeKeys: Extension = [
  chords(),
  // Several cursors and selections at once; CodeMirror keeps just one unless told.
  EditorState.allowMultipleSelections.of(true),
  keymap.of([
    { key: "Mod-l", run: selectLine, preventDefault: true },
    { key: "Shift-Alt-i", run: cursorsAtLineEnds, preventDefault: true },
    { key: "Mod-Shift-Enter", run: insertLineAbove, preventDefault: true },
  ]),
  // Alt+click puts another cursor; Alt+drag still selects a column.
  EditorView.clickAddsSelectionRange.of((e) => e.altKey),
];
