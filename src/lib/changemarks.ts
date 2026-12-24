// Change marks in code files: a bar beside each line added or changed since the file was
// last saved, and a small triangle where lines were removed. Worked out against the text on
// disk, so Ctrl+S clears them.

import { Annotation, Facet, StateEffect, StateField, RangeSet, Text, type Extension, type EditorState } from "@codemirror/state";
import { EditorView, GutterMarker, ViewPlugin, gutter, type ViewUpdate } from "@codemirror/view";
import { Chunk } from "@codemirror/merge";

/**
 * The file's text as last saved: a string, null for a file not on disk yet (all of it is
 * new), undefined when there is nothing to compare with (marks off).
 */
export const savedTextFacet = Facet.define<() => string | null | undefined, () => string | null | undefined>({
  combine: (v) => v[0] ?? (() => undefined),
});

/** Works the marks out again: after an edit (shortly), or when the saved text changed. */
export const refreshChanges = StateEffect.define<null>();

/** Marks lines another app wrote that went into the saved text too: the marks stay right without working them out again. */
export const alreadySaved = Annotation.define<boolean>();

type Kind = "added" | "changed" | "removed";

class ChangeMarker extends GutterMarker {
  constructor(readonly kind: Kind) {
    super();
    this.elementClass = `cm-change-${kind}`;
  }
  eq(other: ChangeMarker) {
    return other.kind === this.kind;
  }
  toDOM() {
    const el = document.createElement("div");
    el.className = `cm-change-mark cm-change-mark-${this.kind}`;
    return el;
  }
}
const markers: Record<Kind, ChangeMarker> = {
  added: new ChangeMarker("added"),
  changed: new ChangeMarker("changed"),
  removed: new ChangeMarker("removed"),
};

/** Lines `from`…`to` of `doc` cover (`to` one past the last line, or equal to `from`). */
function lineCount(doc: Text, from: number, to: number): [first: number, count: number] {
  if (to <= from) return [doc.lineAt(Math.min(from, doc.length)).number, 0];
  const first = doc.lineAt(from).number;
  const last = doc.lineAt(Math.min(to - 1, doc.length)).number;
  return [first, last - first + 1];
}

/** The last saved text looked at: the same one is compared after every pause in typing. */
let lastBase: { saved: string; doc: Text } | null = null;
function baseDoc(saved: string): Text {
  if (lastBase?.saved !== saved) lastBase = { saved, doc: Text.of(saved.split(/\r?\n/)) };
  return lastBase!.doc;
}

/** The marks for `state` against `saved`, line by line. */
export function changeMarks(saved: string | null, doc: Text): { line: number; kind: Kind }[] {
  if (saved === null) return doc.length ? Array.from({ length: doc.lines }, (_, i) => ({ line: i + 1, kind: "added" as Kind })) : [];
  const base = baseDoc(saved);
  const out: { line: number; kind: Kind }[] = [];
  for (const c of Chunk.build(base, doc, { scanLimit: 500, timeout: 200 })) {
    const [, inA] = lineCount(base, c.fromA, c.toA);
    const [first, inB] = lineCount(doc, c.fromB, c.toB);
    if (inB === 0) {
      // Removed lines: a triangle on the line that now follows them.
      if (inA > 0) out.push({ line: first, kind: "removed" });
      continue;
    }
    const kind: Kind = inA === 0 ? "added" : "changed";
    for (let n = first; n < first + inB; n++) out.push({ line: n, kind });
  }
  return out;
}

function build(state: EditorState): RangeSet<ChangeMarker> {
  const saved = state.facet(savedTextFacet)();
  if (saved === undefined) return RangeSet.empty;
  const doc = state.doc;
  const marks = changeMarks(saved, doc);
  // One mark per line; a removal and a change on the same line show as the change.
  const seen = new Map<number, Kind>();
  for (const m of marks) if (!seen.has(m.line) || seen.get(m.line) === "removed") seen.set(m.line, m.kind);
  return RangeSet.of(
    [...seen].sort((a, b) => a[0] - b[0]).map(([line, kind]) => markers[kind].range(doc.line(line).from)),
  );
}

const changeField = StateField.define<RangeSet<ChangeMarker>>({
  create: build,
  update(marks, tr) {
    if (tr.effects.some((e) => e.is(refreshChanges))) return build(tr.state);
    // Until the marks are worked out again, they move with the text.
    return tr.docChanged ? marks.map(tr.changes) : marks;
  },
});

/** The marked lines of a code file, by where they start: for the minimap. */
export function changedLines(state: EditorState): { from: number; kind: Kind }[] {
  const marks = state.field(changeField, false);
  const out: { from: number; kind: Kind }[] = [];
  marks?.between(0, state.doc.length, (from, _to, m) => void out.push({ from, kind: m.kind }));
  return out;
}

/** Works the marks out again a moment after typing stops. */
const refresher = ViewPlugin.fromClass(
  class {
    timer: ReturnType<typeof setTimeout> | undefined;
    constructor(readonly view: EditorView) {}
    update(u: ViewUpdate) {
      if (!u.transactions.some((tr) => tr.docChanged && !tr.annotation(alreadySaved))) return;
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.view.dispatch({ effects: refreshChanges.of(null) }), 250);
    }
    destroy() {
      clearTimeout(this.timer);
    }
  },
);

const changeLook = EditorView.baseTheme({
  // The column keeps its width with no mark in view, so the text doesn't move as marks scroll by.
  ".cm-changeGutter": { width: "4px" },
  ".cm-changeGutter .cm-gutterElement": { width: "4px", padding: "0", position: "relative" },
  ".cm-change-mark-added, .cm-change-mark-changed": { position: "absolute", inset: "1px 0", width: "3px", borderRadius: "1px" },
  ".cm-change-mark-added": { backgroundColor: "var(--diff-added, #3fa66a)" },
  ".cm-change-mark-changed": { backgroundColor: "var(--diff-changed, #4a8fd6)" },
  // A small triangle pointing at the gap the removed lines left, on the line's top edge.
  ".cm-change-mark-removed": {
    position: "absolute",
    top: "-4px",
    left: "0",
    width: "0",
    height: "0",
    borderTop: "4px solid transparent",
    borderBottom: "4px solid transparent",
    borderLeft: "6px solid var(--diff-removed, #d65a5a)",
  },
});

/** In code files: the marks, in a narrow gutter between the line numbers and the text. */
export const changeGutter: Extension = [
  changeField,
  refresher,
  gutter({
    class: "cm-changeGutter",
    markers: (view) => view.state.field(changeField),
  }),
  changeLook,
];
