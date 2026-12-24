// Comparing two files in the split view: each editor marks its own side of the differences,
// and empty space stands in for lines only the other side has, so the two stay line for line.

import { StateEffect, StateField, type EditorState, type Extension, type Text, type Range } from "@codemirror/state";
import { Decoration, EditorView, WidgetType, type DecorationSet } from "@codemirror/view";
import { Chunk } from "@codemirror/merge";

export type DiffSide = "a" | "b";

/** One side's marks: changed lines, changed text in them, and gaps for the other side's extra lines. */
export interface SideMarks {
  side: DiffSide;
  lines: number[];
  text: { from: number; to: number }[];
  gaps: { pos: number; lines: number; before: boolean }[];
}

/** Sets (or, with null, clears) what an editor marks as its side of a comparison. */
export const setDiff = StateEffect.define<SideMarks | null>();

class Gap extends WidgetType {
  constructor(readonly lines: number) {
    super();
  }
  eq(other: Gap) {
    return other.lines === this.lines;
  }
  toDOM(view: EditorView) {
    const el = document.createElement("div");
    el.className = "cm-diff-gap";
    el.style.height = `${this.lines * view.defaultLineHeight}px`;
    return el;
  }
  get estimatedHeight() {
    return -1;
  }
}

function build(doc: Text, m: SideMarks): DecorationSet {
  const line = Decoration.line({ class: `cm-diff-line cm-diff-${m.side}` });
  const text = Decoration.mark({ class: `cm-diff-text cm-diff-${m.side}` });
  const out: Range<Decoration>[] = [];
  for (const n of m.lines) if (n <= doc.lines) out.push(line.range(doc.line(n).from));
  for (const t of m.text) if (t.to > t.from && t.to <= doc.length) out.push(text.range(t.from, t.to));
  for (const g of m.gaps) {
    const pos = Math.min(g.pos, doc.length);
    out.push(Decoration.widget({ widget: new Gap(g.lines), block: true, side: g.before ? -1 : 1 }).range(pos));
  }
  return Decoration.set(out, true);
}

/** This editor's side of the comparison and its marks; null when it isn't compared. */
export const diffField = StateField.define<{ side: DiffSide; marks: DecorationSet } | null>({
  create: () => null,
  update(value, tr) {
    for (const e of tr.effects) if (e.is(setDiff)) return e.value && { side: e.value.side, marks: build(tr.state.doc, e.value) };
    // Edits keep the marks in place until the comparison is worked out again.
    return value && tr.docChanged ? { side: value.side, marks: value.marks.map(tr.changes) } : value;
  },
  provide: (f) => EditorView.decorations.from(f, (v) => v?.marks ?? Decoration.none),
});

/** The marks where they are now, for the minimap: changed lines (1-based), changed text, and the gaps' positions. */
export function diffParts(state: EditorState) {
  const value = state.field(diffField, false);
  if (!value) return null;
  const lines: number[] = [];
  const text: { from: number; to: number }[] = [];
  const gaps: { line: number; before: boolean }[] = [];
  for (const it = value.marks.iter(); it.value; it.next()) {
    if (it.value.spec.widget) gaps.push({ line: state.doc.lineAt(it.from).number, before: it.value.spec.side < 0 });
    else if (it.to > it.from) text.push({ from: it.from, to: it.to });
    else lines.push(state.doc.lineAt(it.from).number);
  }
  return { side: value.side, lines, text, gaps };
}

const diffTheme = EditorView.baseTheme({
  ".cm-diff-line.cm-diff-a": { backgroundColor: "color-mix(in srgb, var(--hl-red) 55%, transparent)" },
  ".cm-diff-line.cm-diff-b": { backgroundColor: "color-mix(in srgb, var(--hl-green) 55%, transparent)" },
  ".cm-diff-text.cm-diff-a": { backgroundColor: "var(--hl-red)" },
  ".cm-diff-text.cm-diff-b": { backgroundColor: "var(--hl-green)" },
  ".cm-diff-gap": {
    backgroundImage:
      "repeating-linear-gradient(-45deg, transparent 0 6px, color-mix(in srgb, var(--text-3) 14%, transparent) 6px 7px)",
  },
});

/** In every editor; does nothing until a comparison sets its marks. */
export const diffMarks: Extension = [diffField, diffTheme];

/** A changed stretch: where it starts in each document, for going from change to change. */
export interface DiffChunk {
  fromA: number;
  fromB: number;
}

/** Lines `from`…`to` (a chunk's range, `to` one past its last line or equal to `from`). */
function linesOf(doc: Text, from: number, to: number): number[] {
  if (to <= from) return [];
  const first = doc.lineAt(from).number;
  const last = doc.lineAt(Math.min(to - 1, doc.length)).number;
  return Array.from({ length: last - first + 1 }, (_, i) => first + i);
}

/**
 * Works out both sides' marks for documents `a` (left) and `b` (right), and the changed
 * stretches for going between them.
 */
export function compareDocs(a: Text, b: Text): { a: SideMarks; b: SideMarks; chunks: DiffChunk[] } {
  const ma: SideMarks = { side: "a", lines: [], text: [], gaps: [] };
  const mb: SideMarks = { side: "b", lines: [], text: [], gaps: [] };
  const chunks = Chunk.build(a, b, { scanLimit: 500, timeout: 300 });
  for (const c of chunks) {
    const la = linesOf(a, c.fromA, c.toA);
    const lb = linesOf(b, c.fromB, c.toB);
    ma.lines.push(...la);
    mb.lines.push(...lb);
    for (const ch of c.changes) {
      ma.text.push({ from: c.fromA + ch.fromA, to: c.fromA + ch.toA });
      mb.text.push({ from: c.fromB + ch.fromB, to: c.fromB + ch.toB });
    }
    // The side with fewer lines gets a gap as tall as the difference, after its part of the
    // stretch (or, if it has none, before the line where the stretch would be).
    const diff = la.length - lb.length;
    if (diff !== 0) {
      const [short, doc, lines, from] = diff > 0 ? [mb, b, lb, c.fromB] : [ma, a, la, c.fromA];
      const n = Math.abs(diff);
      if (lines.length) short.gaps.push({ pos: doc.line(lines[lines.length - 1]).to, lines: n, before: false });
      else if (from < doc.length || doc.length === 0) short.gaps.push({ pos: from, lines: n, before: true });
      else short.gaps.push({ pos: doc.length, lines: n, before: false });
    }
  }
  return { a: ma, b: mb, chunks: chunks.map((c) => ({ fromA: c.fromA, fromB: c.fromB })) };
}

/** Whether an editor state is a side of the comparison on screen, with or without differences. */
export const hasDiffMarks = (state: EditorState): boolean => !!state.field(diffField, false);
