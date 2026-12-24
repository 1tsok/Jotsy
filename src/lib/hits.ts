// Search hits, looked for a piece of the file at a time, so a file of many megabytes doesn't
// hold the window up.

import { EditorSelection, type EditorState } from "@codemirror/state";
import { EditorView, type Command } from "@codemirror/view";
import { findNext, findPrevious, getSearchQuery, searchPanelOpen, type SearchQuery } from "@codemirror/search";

export interface Hit {
  from: number;
  to: number;
}

const CHUNK = 200_000;
/** How far past its piece a regular expression's hit may reach. */
const REACH = 10_000;
/** Characters whose normal form depends on their neighbors. */
const CONTEXTUAL = /[\p{M}\u03a3]/u;

/** Whether a piece of text may have the query, by a much faster look than CodeMirror's own search. */
function mayHave(state: EditorState, q: SearchQuery, from: number, to: number): boolean {
  if (q.regexp) return true;
  const text = state.sliceDoc(from, to);
  if (CONTEXTUAL.test(text)) return true;
  const plain = (s: string) => (q.caseSensitive ? s.normalize("NFKD") : s.normalize("NFKD").toLowerCase());
  return plain(text).includes(plain(q.search));
}

/** The hits that start from `from` up to `end` and end by `limit`. */
function hitsIn(state: EditorState, q: SearchQuery, from: number, end: number, limit: number, max = Infinity): Hit[] {
  const to = Math.min(limit, end + (q.regexp ? REACH : q.search.length * 20));
  const out: Hit[] = [];
  if (!mayHave(state, q, from, to)) return out;
  const cursor = q.getCursor(state, from, to);
  for (let r = cursor.next(); !r.done && out.length < max; r = cursor.next()) {
    if (r.value.from >= end && end < limit) break;
    out.push({ from: r.value.from, to: r.value.to });
  }
  return out;
}

/** The end of the piece that starts at `from`: the end of a line, so patterns with ^ and $ work. */
const pieceEnd = (state: EditorState, from: number, to: number) =>
  to - from <= CHUNK ? to : Math.min(to, state.doc.lineAt(from + CHUNK).to + 1);

/** All hits from `from` to `to`, in groups: one per piece of the file. */
export function* hitGroups(state: EditorState, q: SearchQuery, from = 0, to = state.doc.length, max = Infinity): Generator<Hit[]> {
  let last = -1;
  for (let pos = from; ; ) {
    const end = pieceEnd(state, pos, to);
    // An empty hit right after another isn't one.
    const group = hitsIn(state, q, pos, end, to, max).filter((h) => h.to > h.from || h.from > last);
    if (group.length) last = group[group.length - 1].to;
    yield group;
    if (end >= to) return;
    pos = Math.max(end, last);
  }
}

const SLICE_MS = 12;

/**
 * Finds up to `max` hits. `found` gets those so far: once before this returns, which is all of
 * them in an ordinary file, then after each slice of work until `complete`. Returns a way to stop.
 */
export function collectHits(state: EditorState, q: SearchQuery, max: number, found: (hits: Hit[], complete: boolean) => void): () => void {
  const groups = hitGroups(state, q, 0, state.doc.length, max);
  const hits: Hit[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  const work = () => {
    const until = performance.now() + SLICE_MS;
    let complete = false;
    do {
      const next = groups.next();
      if (!next.done) hits.push(...next.value.slice(0, max - hits.length));
      complete = !!next.done || hits.length >= max;
    } while (!complete && performance.now() < until);
    if (!complete) timer = setTimeout(work);
    found(hits, complete);
  };
  work();
  return () => clearTimeout(timer);
}

export function hitAfter(state: EditorState, q: SearchQuery, pos: number): Hit | null {
  for (const [from, to] of [[pos, state.doc.length], [0, state.doc.length]])
    for (const group of hitGroups(state, q, from, to, 1)) if (group.length) return group[0];
  return null;
}

export function hitBefore(state: EditorState, q: SearchQuery, pos: number): Hit | null {
  for (const limit of [pos, state.doc.length]) {
    for (let end = limit; ; ) {
      const from = end <= CHUNK ? 0 : state.doc.lineAt(end - CHUNK).from;
      const last = hitsIn(state, q, from, end, limit).pop();
      if (last) return last;
      if (!from) break;
      end = from;
    }
  }
  return null;
}

/** Goes to a hit, or leaves it to CodeMirror's command when there's nothing to look for yet. */
const goTo =
  (find: (state: EditorState, q: SearchQuery) => Hit | null, otherwise: Command): Command =>
  (view) => {
    const q = getSearchQuery(view.state);
    if (!q.valid || !searchPanelOpen(view.state)) return otherwise(view);
    const hit = find(view.state, q);
    if (!hit) return true;
    const range = EditorSelection.range(hit.from, hit.to);
    view.dispatch({
      selection: range,
      effects: [
        EditorView.scrollIntoView(range),
        EditorView.announce.of(`${view.state.sliceDoc(hit.from, Math.min(hit.to, hit.from + 100))}, line ${view.state.doc.lineAt(hit.from).number}`),
      ],
      userEvent: "select.search",
    });
    return true;
  };

export const nextHit = goTo((state, q) => hitAfter(state, q, state.selection.main.to), findNext);
export const previousHit = goTo((state, q) => hitBefore(state, q, state.selection.main.from), findPrevious);
