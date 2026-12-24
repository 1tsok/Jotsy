// The minimap in code files: the whole file in tiny colored lines on the right, as in VS Code,
// with the part on screen, the change marks and the search hits. Click or drag to scroll.
// While two files are compared it marks their differences, in notes and plain text too.

import { Facet, type EditorState, type Extension } from "@codemirror/state";
import { EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { syntaxTree } from "@codemirror/language";
import { highlightTree, type Highlighter } from "@lezer/highlight";
import { getSearchQuery, searchPanelOpen } from "@codemirror/search";
import { changedLines } from "./changemarks";
import { diffField, diffParts, hasDiffMarks } from "./diffview";

/** How code is colored, handed in by the editor (it owns the highlight style). */
export const minimapHighlighter = Facet.define<Highlighter, Highlighter | null>({
  combine: (v) => v[0] ?? null,
});

export const MINIMAP_WIDTH = 90;
/** Room on the left for the change marks, in CSS pixels. */
const TEXT_X = 5;
const MAX_HITS = 5000;
/** The strip on the right with the whole file's differences, when the map can't show all of it. */
const STRIP_W = 6;

/** Which lines the map shows, and where the part on screen is, in map lines. */
export function mapWindow(o: { lines: number; fit: number; first: number; visible: number; scrolled: number }) {
  const start = o.lines <= o.fit ? 0 : Math.round(o.scrolled * (o.lines - o.fit));
  return { start, sliderTop: o.first - 1 - start, sliderLines: Math.max(1, o.visible) };
}

class Minimap {
  dom: HTMLElement;
  canvas: HTMLCanvasElement;
  /** Colors by highlight class, read from the page so they follow the theme. */
  colors = new Map<string, string>();
  start = 0;
  /** One map line in CSS pixels, as last drawn: for clicks. */
  lineH = 3;
  /** Whether the strip was drawn: a click on it goes by the whole file. */
  strip = false;
  frame = 0;
  timer: ReturnType<typeof setTimeout> | undefined;
  onScroll = () => this.schedule();
  // Missing in tests (jsdom).
  resize = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => this.schedule());

  constructor(readonly view: EditorView) {
    this.dom = document.createElement("div");
    this.dom.className = "cm-minimap";
    this.dom.setAttribute("aria-hidden", "true");
    this.canvas = document.createElement("canvas");
    this.dom.appendChild(this.canvas);
    view.dom.appendChild(this.dom);
    view.scrollDOM.addEventListener("scroll", this.onScroll, { passive: true });
    this.resize?.observe(this.dom);
    this.dom.addEventListener("mousedown", (e) => this.press(e));
    this.schedule();
  }

  update(u: ViewUpdate) {
    if (u.docChanged) {
      // Colors and marks settle a moment after typing.
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.schedule(), 120);
      return;
    }
    if (u.viewportChanged || u.geometryChanged || u.transactions.length) this.schedule();
  }

  schedule() {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.draw();
    });
  }

  /** The highlight class's color, as the editor shows it. */
  color(cls: string, fallback: string): string {
    let c = this.colors.get(cls);
    if (c === undefined) {
      const probe = document.createElement("span");
      probe.className = cls;
      this.view.contentDOM.appendChild(probe);
      c = getComputedStyle(probe).color || fallback;
      probe.remove();
      this.colors.set(cls, c);
    }
    return c;
  }

  /** What part of the file is on screen. */
  screen() {
    const { view } = this;
    const scroller = view.scrollDOM;
    const top = scroller.scrollTop - view.documentPadding.top;
    const doc = view.state.doc;
    const first = doc.lineAt(view.lineBlockAtHeight(Math.max(0, top)).from).number;
    const last = doc.lineAt(view.lineBlockAtHeight(Math.max(0, top + scroller.clientHeight - 1)).from).number;
    const room = scroller.scrollHeight - scroller.clientHeight;
    return { first, visible: last - first + 1, scrolled: room > 0 ? Math.min(1, Math.max(0, scroller.scrollTop / room)) : 0 };
  }

  draw() {
    const { view, canvas } = this;
    const state = view.state;
    const doc = state.doc;
    const w = this.dom.clientWidth;
    const h = this.dom.clientHeight;
    if (!w || !h) return;
    const dpr = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    // Drawn in screen pixels so the bars stay sharp at any zoom: a line is a 2-pixel bar and a
    // 1-pixel gap, a character one pixel wide, each pixel scaled up to whole screen pixels.
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const W = canvas.width;
    const H = canvas.height;
    ctx.clearRect(0, 0, W, H);
    this.colors.clear();
    const px = Math.max(1, Math.round(dpr));
    const bar = 2 * px;
    const lh = bar + px;
    this.lineH = lh / dpr;
    const textX = Math.round(TEXT_X * dpr);

    const fit = Math.floor(H / lh);
    const scr = this.screen();
    const win = mapWindow({ lines: doc.lines, fit, ...scr });
    this.start = win.start;
    const firstLine = win.start + 1;
    const lastLine = Math.min(doc.lines, win.start + fit);
    const maxChars = Math.floor((W - textX) / px);
    const plain = getComputedStyle(view.contentDOM).color;
    const highlighter = state.facet(minimapHighlighter);
    const tree = syntaxTree(state);
    const tabSize = state.tabSize;

    // Comparing: removed text is on the left side, added text on the right, as in the editors.
    const diff = diffParts(state);
    const css = getComputedStyle(this.dom);
    const cssColor = (name: string) => css.getPropertyValue(name).trim();
    const [own, other] = diff?.side === "a" ? ["red", "green"] : ["green", "red"];
    const changed = new Set(diff?.lines);
    const changedText = (diff?.text ?? []).filter((t) => t.to >= doc.line(firstLine).from && t.from <= doc.line(lastLine).to);
    let nextText = 0;

    for (let n = firstLine; n <= lastLine; n++) {
      const line = doc.line(n);
      const y = (n - firstLine) * lh;
      // Columns of each character, with tabs as wide as the editor draws them.
      const text = line.text.length > 400 ? line.text.slice(0, 400) : line.text;
      const cols: number[] = [];
      let col = 0;
      for (let i = 0; i < text.length; i++) {
        cols.push(col);
        col += text[i] === "\t" ? tabSize - (col % tabSize) : 1;
      }
      if (changed.has(n)) {
        ctx.fillStyle = cssColor(`--hl-${own}`);
        ctx.fillRect(0, y, W, lh);
        // The changed words once more, so they stand out of their line.
        while (nextText < changedText.length && changedText[nextText].to <= line.from) nextText++;
        for (let k = nextText; k < changedText.length && changedText[k].from < line.to; k++) {
          const from = Math.max(0, changedText[k].from - line.from);
          const to = Math.min(text.length, changedText[k].to - line.from);
          if (to > from) ctx.fillRect(textX + cols[from] * px, y, (cols[to - 1] + 1 - cols[from]) * px, lh);
        }
      }
      ctx.globalAlpha = 0.75;
      const styles: (string | null)[] = new Array(text.length).fill(null);
      if (highlighter && text.length) {
        highlightTree(
          tree,
          highlighter,
          (from, to, cls) => {
            for (let p = Math.max(from, line.from); p < Math.min(to, line.from + text.length); p++) styles[p - line.from] = cls;
          },
          line.from,
          line.from + text.length,
        );
      }
      // Runs of characters in one color, spaces left out.
      let i = 0;
      while (i < text.length) {
        if (text[i] === " " || text[i] === "\t") {
          i++;
          continue;
        }
        const cls = styles[i];
        let j = i + 1;
        while (j < text.length && styles[j] === cls && text[j] !== " " && text[j] !== "\t") j++;
        const x0 = cols[i];
        if (x0 >= maxChars) break;
        const x1 = Math.min(maxChars, cols[j - 1] + 1);
        ctx.fillStyle = cls ? this.color(cls, plain) : plain;
        ctx.fillRect(textX + x0 * px, y, (x1 - x0) * px, bar);
        i = j;
      }
      ctx.globalAlpha = 1;
    }

    // Lines only the other side has: a thin line where they'd be, in that side's color.
    if (diff) {
      ctx.fillStyle = cssColor(`--swatch-${other}`);
      for (const g of diff.gaps) {
        const y = (g.line - firstLine + (g.before ? 0 : 1)) * lh - px;
        if (y >= -px && y < H) ctx.fillRect(0, Math.max(0, y), W, px);
      }
    }

    const yOf = (pos: number) => (doc.lineAt(pos).number - firstLine) * lh;
    const onMap = (y: number) => y >= -lh && y < H;

    // Search hits: a bar across the whole width, as in VS Code.
    const query = getSearchQuery(state);
    if (searchPanelOpen(state) && query.valid) {
      ctx.fillStyle = "rgba(242, 160, 40, 0.8)";
      // Only in the lines on the map: the whole file would be searched on every frame.
      const cursor = query.getCursor(state, doc.line(firstLine).from, doc.line(lastLine).to);
      let lastY = -1;
      for (let k = 0; k < MAX_HITS; k++) {
        const next = cursor.next();
        if (next.done) break;
        const y = yOf(next.value.from);
        if (y === lastY || !onMap(y)) continue;
        lastY = y;
        ctx.fillRect(0, y, W, bar);
      }
    }

    // Change marks on the left edge.
    for (const m of changedLines(state)) {
      const y = yOf(m.from);
      if (!onMap(y)) continue;
      ctx.fillStyle = m.kind === "added" ? "#3fa66a" : m.kind === "changed" ? "#4a8fd6" : "#d65a5a";
      ctx.fillRect(0, m.kind === "removed" ? y - px : y, 3 * px, m.kind === "removed" ? bar : lh);
    }

    // The part on screen.
    const sy = win.sliderTop * lh;
    const sh = win.sliderLines * lh;
    ctx.fillStyle = cssColor("--minimap-slider") || "rgba(128,128,128,0.16)";
    ctx.fillRect(0, sy, W, sh);

    // A long file's differences outside the map's part, all of them scaled to its height.
    this.strip = !!diff && doc.lines > fit;
    if (diff && this.strip) {
      const x = W - Math.round(STRIP_W * dpr);
      const mark = (line: number, color: string) => {
        ctx.fillStyle = color;
        ctx.fillRect(x, Math.min(H - bar, Math.floor(((line - 1) / doc.lines) * H)), W - x, Math.max(bar, Math.ceil(H / doc.lines)));
      };
      ctx.clearRect(x - px, 0, W - x + px, H);
      const [ownColor, otherColor] = [cssColor(`--swatch-${own}`), cssColor(`--swatch-${other}`)];
      for (const g of diff.gaps) mark(g.line, otherColor);
      for (const n of diff.lines) mark(n, ownColor);
    }
  }

  /** Click or drag: the line under the pointer comes to the middle of the screen. */
  press(e: MouseEvent) {
    if (e.button !== 0) return;
    e.preventDefault();
    const onStrip = this.strip && e.clientX >= this.dom.getBoundingClientRect().right - STRIP_W;
    const go = (ev: MouseEvent) => {
      const rect = this.dom.getBoundingClientRect();
      const doc = this.view.state.doc;
      const y = ev.clientY - rect.top;
      const at = onStrip ? Math.floor((y / rect.height) * doc.lines) : this.start + Math.floor(y / this.lineH);
      const n = Math.min(doc.lines, Math.max(1, at + 1));
      this.view.dispatch({ effects: EditorView.scrollIntoView(doc.line(n).from, { y: "center" }) });
    };
    go(e);
    const move = (ev: MouseEvent) => go(ev);
    const up = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  }

  destroy() {
    cancelAnimationFrame(this.frame);
    clearTimeout(this.timer);
    this.resize?.disconnect();
    this.view.scrollDOM.removeEventListener("scroll", this.onScroll);
    this.dom.remove();
  }
}

const minimapLook = EditorView.theme({
  "&.cm-has-minimap .cm-scroller": { marginRight: `${MINIMAP_WIDTH}px` },
  ".cm-minimap": {
    position: "absolute",
    top: "0",
    right: "0",
    bottom: "0",
    width: `${MINIMAP_WIDTH}px`,
    cursor: "default",
    "--minimap-slider": "color-mix(in srgb, var(--text-1) 9%, transparent)",
  },
  ".cm-minimap canvas": { display: "block" },
});

const always = Facet.define<boolean, boolean>({ combine: (v) => v.includes(true) });
/** Settings → Editor; off means none while comparing either. */
let allowed = true;
export const allowMinimap = (on: boolean) => void (allowed = on);
const isShown = (state: EditorState) => state.facet(always) || (allowed && hasDiffMarks(state));

/** The minimap all the time, for code files; `on` comes from Settings. */
export const minimapExt = (on: boolean): Extension => always.of(on);

/** For every editor: shows the minimap in code files, and in any file while it's compared. */
export const minimap: Extension = [
  ViewPlugin.fromClass(
    class {
      map: Minimap | null = null;
      constructor(view: EditorView) {
        if (isShown(view.state)) this.map = new Minimap(view);
      }
      update(u: ViewUpdate) {
        if (!isShown(u.state)) {
          this.map?.destroy();
          this.map = null;
        } else if (this.map) this.map.update(u);
        else this.map = new Minimap(u.view);
      }
      destroy() {
        this.map?.destroy();
      }
    },
  ),
  EditorView.editorAttributes.compute([always, diffField], (state): Record<string, string> => (isShown(state) ? { class: "cm-has-minimap" } : {})),
  minimapLook,
];
