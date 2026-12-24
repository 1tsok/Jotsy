// Search hits found a piece of the file at a time.

import { describe, expect, it, vi } from "vitest";
import { EditorState } from "@codemirror/state";
import { SearchQuery } from "@codemirror/search";
import { collectHits, hitAfter, hitBefore, hitGroups, type Hit } from "./hits";

const lines = Array.from({ length: 20_000 }, (_, i) => `line ${i} Frame ${i % 7 ? "ok" : "ЇЖАК é"} end`);
lines[15_000] += " needle";
const state = EditorState.create({ doc: lines.join("\n") });
const query = (search: string, o = {}) => new SearchQuery({ search, literal: true, ...o });
const stock = (q: SearchQuery) => {
  const out: Hit[] = [];
  const c = q.getCursor(state);
  for (let r = c.next(); !r.done; r = c.next()) out.push({ from: r.value.from, to: r.value.to });
  return out;
};

describe("search hits", () => {
  it("are the ones CodeMirror finds", () => {
    expect(state.doc.length).toBeGreaterThan(400_000);
    for (const q of [
      query("frame"),
      query("frame", { caseSensitive: true }),
      query("їжак"),
      query("e"),
      query("needle"),
      query("ram"),
      query("ram", { wholeWord: true }),
      query("frame", { wholeWord: true }),
      query("^line \\d+5 ", { regexp: true, literal: false }),
      query("end\\nline", { regexp: true, literal: false }),
      query("x*", { regexp: true, literal: false }),
    ]) {
      const all = stock(q);
      const mine = [...hitGroups(state, q)].flat();
      expect(mine.length, q.search).toBe(all.length);
      expect(mine, q.search).toEqual(all);
    }
  });

  it("are gone through in both directions, around the ends", () => {
    const all = stock(query("needle"));
    expect(all).toHaveLength(1);
    const [n] = all;
    for (const pos of [0, n.to, state.doc.length]) {
      expect(hitAfter(state, query("needle"), pos)).toEqual(n);
      expect(hitBefore(state, query("needle"), pos)).toEqual(n);
    }
    const frames = stock(query("frame"));
    expect(hitAfter(state, query("frame"), frames[9000].to)).toEqual(frames[9001]);
    expect(hitBefore(state, query("frame"), frames[9000].from)).toEqual(frames[8999]);
    expect(hitAfter(state, query("nowhere"), 5)).toBeNull();
    expect(hitBefore(state, query("nowhere"), 5)).toBeNull();
  });

  it("are counted up to a limit, and can be called off", async () => {
    const got = vi.fn();
    collectHits(state, query("frame"), 1000, got);
    await vi.waitFor(() => expect(got.mock.lastCall![1]).toBe(true));
    expect(got.mock.lastCall![0]).toHaveLength(1000);
    const small = vi.fn();
    collectHits(EditorState.create({ doc: "a b a" }), query("a"), 1000, small);
    // At once in a small file.
    expect(small.mock.calls).toEqual([[[{ from: 0, to: 1 }, { from: 4, to: 5 }], true]]);
  });
});
