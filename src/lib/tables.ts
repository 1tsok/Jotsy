// Tables: a GFM table renders as a real table whose cells are edited in place, so its
// Markdown never shows. Each edit writes the whole table back, padded, as one change.
// Tab / Enter / arrows move between cells; the + bars add a row or a column; the right-click
// menu inserts, deletes, aligns, or opens the table's Markdown (the cursor on its lines).

import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import { EditorSelection, EditorState, Prec, type Extension, type Text } from "@codemirror/state";
import { EditorView, WidgetType, keymap } from "@codemirror/view";
import { redo, undo } from "@codemirror/commands";
import type { SyntaxNode } from "@lezer/common";
import { copyText } from "./api";
import { comboOf, hotkeys, type CommandId } from "./hotkeys.svelte";
import {
  deleteColumn,
  deleteRow,
  duplicateColumn,
  duplicateRow,
  insertColumn,
  insertRow,
  BR,
  cellsToTsv,
  moveColumn,
  moveRow,
  parseInline,
  parseTable,
  plainText,
  renderInline,
  toRawEnd,
  toRawStart,
  toVisible,
  tsvToCells,
  visibleText,
  serializeTable,
  setAlign,
  setCell,
  sortByColumn,
  type Align,
  type TableModel,
} from "./tablemodel";

// ---------- Finding tables ----------

/** A table inside a quote or a list keeps its Markdown: its lines carry the quote's ">" or indent. */
export function isNestedTable(node: SyntaxNode): boolean {
  for (let n = node.parent; n; n = n.parent) if (n.name === "Blockquote" || n.name === "ListItem") return true;
  return false;
}

/** The whole lines a table node covers. */
export function tableLines(doc: Text, from: number, to: number): { from: number; to: number } {
  const first = doc.lineAt(from);
  let last = doc.lineAt(to);
  if (last.from === to && last.number > first.number) last = doc.line(last.number - 1);
  return { from: first.from, to: last.to };
}

/** The rendered (top-level) table whose lines include `pos`, if any. */
export function tableAt(state: EditorState, pos: number): { from: number; to: number } | null {
  const line = state.doc.lineAt(pos);
  const tree = ensureSyntaxTree(state, Math.min(state.doc.length, line.to + 1), 50) ?? syntaxTree(state);
  // Past the line's indentation, so the node found is the table and not the space before it.
  const at = line.from + line.text.match(/^\s*/)![0].length;
  for (let n: SyntaxNode | null = tree.resolveInner(at, 1); n; n = n.parent) {
    if (n.name === "Table") return isNestedTable(n) ? null : tableLines(state.doc, n.from, n.to);
  }
  return null;
}

// ---------- The widget ----------

/** The live editor of each rendered table, by its root element. */
const tableViews = new WeakMap<HTMLElement, TableView>();

type Caret = "start" | "end" | "all" | number;

export class TableWidget extends WidgetType {
  constructor(readonly source: string) {
    super();
  }
  eq(other: TableWidget) {
    return other.source === this.source;
  }
  get estimatedHeight() {
    return Math.max(2, this.source.split("\n").length - 1) * 35 + 16;
  }
  toDOM(view: EditorView) {
    return new TableView(view, this.source).dom;
  }
  /** The same element stays across edits, so the cell being typed in keeps its focus. */
  updateDOM(dom: HTMLElement) {
    const tv = tableViews.get(dom);
    if (!tv) return false;
    tv.setSource(this.source);
    return true;
  }
  ignoreEvent() {
    return true;
  }
}

/** Text offset of the caret inside `el`, or null when the selection isn't in it. */
function caretOffset(el: HTMLElement): { start: number; end: number } | null {
  const sel = getSelection();
  if (!sel || !sel.rangeCount || !el.contains(sel.anchorNode)) return null;
  const r = sel.getRangeAt(0);
  const pre = document.createRange();
  pre.selectNodeContents(el);
  pre.setEnd(r.startContainer, r.startOffset);
  const start = pre.toString().length;
  return { start, end: start + r.toString().length };
}

/** The DOM point at shown-text offset `offset` inside `el` (which may hold formatted elements). */
function pointAt(el: HTMLElement, offset: number): [Node, number] {
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let left = offset;
  let last: Node | null = null;
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const len = n.textContent?.length ?? 0;
    if (left <= len) return [n, left];
    left -= len;
    last = n;
  }
  return last ? [last, last.textContent?.length ?? 0] : [el, el.childNodes.length];
}

/** Puts the caret in `el` at a shown-text offset (or selects from `at` to `to`, or all of it). */
function placeCaret(el: HTMLElement, at: Caret, to?: number) {
  const sel = getSelection();
  if (!sel) return;
  const range = document.createRange();
  const len = el.textContent?.length ?? 0;
  if (at === "all") range.selectNodeContents(el);
  else {
    const a = at === "start" ? 0 : at === "end" ? len : Math.min(at, len);
    const b = to === undefined ? a : Math.min(to, len);
    range.setStart(...pointAt(el, a));
    range.setEnd(...pointAt(el, b));
  }
  sel.removeAllRanges();
  sel.addRange(range);
}

/**
 * A cell's content written back as Markdown: text as typed, each formatted element wrapped
 * in the marks it carries. An element left empty by editing drops out with its marks.
 */
function cellMarkdown(el: Node): string {
  let s = "";
  el.childNodes.forEach((n) => {
    // Line breaks are written as <br>: a table row is one line in the file.
    if (n.nodeType === Node.TEXT_NODE) s += (n.textContent ?? "").replace(/\r?\n/g, BR);
    else if (n instanceof HTMLElement) {
      if (n.tagName === "BR") {
        if (!n.classList.contains("cm-cell-tail")) s += BR;
        return;
      }
      const inner = cellMarkdown(n);
      if (n.dataset.open !== undefined) {
        if (inner) s += n.dataset.open + inner + (n.dataset.close ?? "");
      } else s += inner;
    }
  });
  return s;
}

type Command = (view: EditorView) => boolean;
/** Bold, italic and code in a cell: the editor's own commands by hotkey, set by editor.ts. */
let cellKeyCommands: Partial<Record<CommandId, Command>> = {};
export function setCellKeyCommands(c: Partial<Record<CommandId, Command>>) {
  cellKeyCommands = c;
}

/** Cells copied from a Jotsy table: pasting the same text back keeps their formatting. */
let copiedCells: { tsv: string; raw: string[][] } | null = null;

type Pos = { row: number; col: number };

/** The smallest change that turns `a` into `b`, offset by `base`. */
function diff(a: string, b: string, base: number) {
  let s = 0;
  while (s < a.length && s < b.length && a[s] === b[s]) s++;
  let e = 0;
  while (e < a.length - s && e < b.length - s && a[a.length - 1 - e] === b[b.length - 1 - e]) e++;
  return { from: base + s, to: base + a.length - e, insert: b.slice(s, b.length - e) };
}

const ALIGN_CSS: Record<string, string> = { left: "left", center: "center", right: "right" };

class TableView {
  readonly dom: HTMLElement;
  private table: HTMLTableElement;
  private model: TableModel;
  /** Whether the last right-click landed in the cell being edited. */
  private editingAtMenu = false;
  /** Whether the last right-click landed in a block of selected cells. */
  private blockAtMenu = false;
  /** A block of selected cells, from where the drag (or shift-click) began to where it is. */
  private anchor: Pos | null = null;
  private head: Pos | null = null;

  constructor(
    readonly view: EditorView,
    private source: string,
  ) {
    this.model = parseTable(source);
    this.dom = document.createElement("div");
    this.dom.className = "cm-table-wrap";
    this.dom.contentEditable = "false";
    const scroll = document.createElement("div");
    scroll.className = "cm-table-scroll";
    this.table = document.createElement("table");
    this.table.className = "cm-table";
    scroll.append(this.table);

    const addRow = this.addButton("cm-table-add-row", "Add row", () => {
      const row = this.model.rows.length;
      this.commit(insertRow(this.model, row), { row, col: 0 });
    });
    const addCol = this.addButton("cm-table-add-col", "Add column", () => {
      const col = this.model.align.length;
      this.commit(insertColumn(this.model, col), { row: 0, col });
    });
    this.dom.append(scroll, addCol, addRow);
    tableViews.set(this.dom, this);

    // Clicks on the frame (not a cell or button) must not put the editor's caret anywhere.
    // A right-click on a cell that isn't being edited leaves it that way: its menu is the
    // table's, without the clipboard items. In the cell being edited it keeps the caret.
    this.dom.addEventListener("mousedown", (e) => {
      const t = e.target as HTMLElement;
      const cell = t.closest<HTMLElement>("td, th");
      if (!cell && !t.closest("button")) e.preventDefault();
      if (!cell) return;
      if (e.button === 2) {
        this.blockAtMenu = this.isBlock() && this.inBlock(this.pos(cell));
        this.editingAtMenu = cell === document.activeElement && !this.blockAtMenu;
        if (cell !== document.activeElement) e.preventDefault();
      } else if (e.button === 0) this.startSelect(e, cell);
    });
    this.table.addEventListener("focusin", (e) => this.onFocus(e.target as HTMLElement));
    this.table.addEventListener("focusout", (e) => this.onBlur(e as FocusEvent));
    this.table.addEventListener("input", (e) => this.onInput(e.target as HTMLElement));
    this.table.addEventListener("keydown", (e) => this.onKey(e));
    this.table.addEventListener("copy", (e) => this.onCopy(e, false));
    this.table.addEventListener("cut", (e) => this.onCopy(e, true));
    this.table.addEventListener("paste", (e) => {
      const cell = (e.target as HTMLElement).closest<HTMLElement>("td, th");
      const text = e.clipboardData?.getData("text/plain");
      if (!cell || text == null) return;
      e.preventDefault();
      // Several cells (tab-separated or on several lines), or into a selected block: a grid.
      if (this.isBlock() || /[\t\n]/.test(text.replace(/\r?\n$/, ""))) this.pasteBlock(text);
      else document.execCommand("insertText", false, text.replace(/\s*\r?\n\s*/g, " "));
    });
    this.render();
  }

  private addButton(cls: string, label: string, run: () => void) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = cls;
    b.title = label;
    b.setAttribute("aria-label", label);
    // An SVG plus sits exactly in the middle; a "+" glyph sits wherever the font puts it.
    b.innerHTML =
      '<svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M5 1v8M1 5h8" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>';
    b.addEventListener("mousedown", (e) => e.preventDefault());
    b.addEventListener("click", (e) => {
      e.preventDefault();
      run();
    });
    return b;
  }

  // ----- Document sync -----

  /** Where the table sits in the document now, or null if its text has moved on. */
  range(): { from: number; to: number } | null {
    let from: number;
    try {
      from = this.view.posAtDOM(this.dom);
    } catch {
      return null;
    }
    const to = from + this.source.length;
    return this.view.state.sliceDoc(from, to) === this.source ? { from, to } : null;
  }

  /** Writes `model` into the document, then focuses a cell if asked. */
  commit(model: TableModel, focus?: { row: number; col: number; caret?: Caret }) {
    const r = this.range();
    if (!r) return;
    const old = this.source;
    const text = serializeTable(model);
    const reshaped = model.rows.length !== this.model.rows.length || model.align.length !== this.model.align.length;
    this.model = model;
    this.source = text;
    if (reshaped || focus) this.render();
    else this.syncCells();
    if (text !== old) this.view.dispatch({ changes: diff(old, text, r.from), userEvent: "input.table" });
    if (focus) this.focusCell(focus.row, focus.col, focus.caret ?? "end");
  }

  /** The document changed under the table (undo, redo, a reload): show the new text. */
  setSource(source: string) {
    if (source === this.source) return;
    const model = parseTable(source);
    const reshaped = model.rows.length !== this.model.rows.length || model.align.length !== this.model.align.length;
    const focused = this.focusedCell();
    this.source = source;
    this.model = model;
    if (reshaped) {
      this.render();
      if (focused) {
        const row = Math.min(focused.row, model.rows.length - 1);
        const col = Math.min(focused.col, model.align.length - 1);
        this.focusCell(row, col, "end");
      }
      return;
    }
    this.syncCells();
  }

  /** Shows the model's text and alignment in every cell; the cell being typed in keeps its caret. */
  private syncCells() {
    this.syncAlign();
    for (const cell of this.cells()) {
      const text = this.model.rows[Number(cell.dataset.row)][Number(cell.dataset.col)];
      if (cell.dataset.raw === text) continue;
      cell.dataset.raw = text;
      if (cell === document.activeElement) {
        const at = caretOffset(cell)?.start ?? Infinity;
        cell.innerHTML = renderInline(text);
        placeCaret(cell, Math.min(at, cell.textContent?.length ?? 0));
      } else cell.innerHTML = renderInline(text);
    }
  }

  // ----- Rendering -----

  private cells(): HTMLElement[] {
    return Array.from(this.table.querySelectorAll<HTMLElement>("td, th"));
  }

  private cell(row: number, col: number): HTMLElement | null {
    return this.table.querySelector<HTMLElement>(`[data-row="${row}"][data-col="${col}"]`);
  }

  private render() {
    const { rows, align } = this.model;
    this.table.textContent = "";
    const head = document.createElement("thead");
    const body = document.createElement("tbody");
    rows.forEach((cells, r) => {
      const tr = document.createElement("tr");
      cells.forEach((text, c) => {
        const td = document.createElement(r === 0 ? "th" : "td");
        td.contentEditable = "plaintext-only";
        td.spellcheck = false;
        td.dataset.row = String(r);
        td.dataset.col = String(c);
        td.dataset.raw = text;
        td.innerHTML = renderInline(text);
        tr.append(td);
      });
      (r === 0 ? head : body).append(tr);
    });
    this.table.append(head, body);
    this.syncAlign();
    if (this.isBlock()) this.showBlock();
  }

  private syncAlign() {
    for (const cell of this.cells()) {
      const a = this.model.align[Number(cell.dataset.col)];
      cell.style.textAlign = a ? ALIGN_CSS[a] : "";
    }
  }

  private focusedCell(): { row: number; col: number } | null {
    const el = document.activeElement as HTMLElement | null;
    if (!el || !this.table.contains(el) || !el.dataset.row) return null;
    return { row: Number(el.dataset.row), col: Number(el.dataset.col) };
  }

  /** Rows (header included) and columns. */
  size(): { rows: number; cols: number } {
    return { rows: this.model.rows.length, cols: this.model.align.length };
  }

  /** Focuses the cell closest to a point (in the row at that height), caret at its end. */
  focusNearest(x: number, y: number) {
    let best: HTMLElement | null = null;
    let bestDist = Infinity;
    for (const cell of this.cells()) {
      const r = cell.getBoundingClientRect();
      const dy = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0;
      const dx = x < r.left ? r.left - x : x > r.right ? x - r.right : 0;
      const dist = dy * 10000 + dx;
      if (dist < bestDist) {
        best = cell;
        bestDist = dist;
      }
    }
    if (best) this.focusCell(Number(best.dataset.row), Number(best.dataset.col), "end");
  }

  focusCell(row: number, col: number, caret: Caret = "end") {
    const cell = this.cell(row, col);
    if (!cell) return;
    cell.focus({ preventScroll: true });
    placeCaret(cell, caret);
    cell.scrollIntoView({ block: "nearest", inline: "nearest" });
  }

  // ----- Editing -----

  /** A cell is edited as formatted text: the marks stay hidden while typing too. */
  private onFocus(cell: HTMLElement) {
    if (!cell.dataset.row) return;
    this.dom.classList.add("cm-table-editing");
  }

  private onBlur(e: FocusEvent) {
    const cell = e.target as HTMLElement;
    if (!cell.dataset.row) return;
    this.dom.classList.remove("cm-table-editing");
    // Written fresh from its Markdown, so text typed at the edge of a mark settles properly.
    cell.innerHTML = renderInline(cell.dataset.raw ?? "");
    // Focus leaving the table (not moving to another of its cells) lets go of a selected block.
    if (!this.table.contains(e.relatedTarget as Node | null)) this.clearBlock();
  }

  private onInput(cell: HTMLElement) {
    if (!cell.dataset.row) return;
    const text = cellMarkdown(cell);
    cell.dataset.raw = text;
    this.commit(setCell(this.model, Number(cell.dataset.row), Number(cell.dataset.col), text));
  }

  /**
   * Runs an editor formatting command on a cell's selection (shown-text offsets): the
   * selection maps onto the cell's Markdown, the command runs there in a scratch editor, and
   * the result shows formatted with the same text selected.
   */
  private formatCell(cell: HTMLElement, cmd: Command, sel: { start: number; end: number }) {
    const raw = cell.dataset.raw ?? "";
    const { map } = visibleText(parseInline(raw));
    const from = toRawStart(map, sel.start, raw.length);
    const to = sel.end > sel.start ? toRawEnd(map, sel.end) : from;
    const scratch = new EditorView({ state: EditorState.create({ doc: raw, selection: EditorSelection.range(from, to) }) });
    cmd(scratch);
    const out = scratch.state.doc.toString();
    const s = scratch.state.selection.main;
    scratch.destroy();
    if (document.activeElement !== cell) cell.focus({ preventScroll: true });
    cell.dataset.raw = out;
    cell.innerHTML = renderInline(out);
    const after = visibleText(parseInline(out)).map;
    placeCaret(cell, toVisible(after, s.from), toVisible(after, s.to));
    this.commit(setCell(this.model, Number(cell.dataset.row), Number(cell.dataset.col), out));
  }

  /** Puts a line break (<br> in the file) in place of the cell's selection. */
  private insertBreak(cell: HTMLElement) {
    const sel = caretOffset(cell);
    if (!sel) return;
    const raw = cell.dataset.raw ?? "";
    const { map } = visibleText(parseInline(raw));
    const from = toRawStart(map, sel.start, raw.length);
    const to = sel.end > sel.start ? toRawEnd(map, sel.end) : from;
    const out = raw.slice(0, from) + BR + raw.slice(to);
    cell.dataset.raw = out;
    cell.innerHTML = renderInline(out);
    placeCaret(cell, sel.start + 1);
    this.commit(setCell(this.model, Number(cell.dataset.row), Number(cell.dataset.col), out));
  }

  /** Whether the caret is on the cell's first (or last) line, going by its visual position. */
  private onFirstLine(cell: HTMLElement): boolean {
    return this.caretLine(cell, -1);
  }
  private onLastLine(cell: HTMLElement): boolean {
    return this.caretLine(cell, 1);
  }
  private caretLine(cell: HTMLElement, dir: -1 | 1): boolean {
    const text = cell.textContent ?? "";
    const o = caretOffset(cell);
    if (!o) return true;
    // No line break on that side and the text doesn't wrap: certainly the edge line.
    const side = dir < 0 ? text.slice(0, o.start) : text.slice(o.end);
    const sel = getSelection();
    const caret = sel?.rangeCount ? sel.getRangeAt(0).getClientRects()[0] : undefined;
    if (!caret) return !side.includes("\n");
    const box = cell.getBoundingClientRect();
    const pad = parseFloat(getComputedStyle(cell).paddingTop) || 0;
    const lineH = caret.height || 20;
    return dir < 0 ? caret.top - box.top - pad < lineH / 2 : box.bottom - pad - caret.bottom < lineH / 2;
  }

  // ----- A block of selected cells -----

  private pos(cell: HTMLElement): Pos {
    return { row: Number(cell.dataset.row), col: Number(cell.dataset.col) };
  }

  isBlock(): boolean {
    return !!this.anchor && !!this.head && (this.anchor.row !== this.head.row || this.anchor.col !== this.head.col);
  }

  /** The selected block's corners, top-left to bottom-right. */
  private rect(): { top: number; left: number; bottom: number; right: number } | null {
    if (!this.anchor || !this.head) return null;
    return {
      top: Math.min(this.anchor.row, this.head.row),
      bottom: Math.max(this.anchor.row, this.head.row),
      left: Math.min(this.anchor.col, this.head.col),
      right: Math.max(this.anchor.col, this.head.col),
    };
  }

  private inBlock(p: Pos): boolean {
    const r = this.rect();
    return !!r && p.row >= r.top && p.row <= r.bottom && p.col >= r.left && p.col <= r.right;
  }

  /** Marks the selected block's cells; inside it, text can't be selected (the block is). */
  private showBlock() {
    const block = this.isBlock();
    this.dom.classList.toggle("cm-table-block", block);
    for (const cell of this.cells()) cell.classList.toggle("cm-cell-selected", block && this.inBlock(this.pos(cell)));
    if (block) {
      const sel = getSelection();
      if (sel && !sel.isCollapsed) sel.collapseToStart();
    }
  }

  clearBlock() {
    if (!this.anchor && !this.head) return;
    this.anchor = this.head = null;
    this.showBlock();
  }

  /** Selects the block from `anchor` to `head` (both kept inside the table). */
  private selectBlock(anchor: Pos, head: Pos) {
    const clamp = (p: Pos) => ({
      row: Math.max(0, Math.min(p.row, this.model.rows.length - 1)),
      col: Math.max(0, Math.min(p.col, this.model.align.length - 1)),
    });
    this.anchor = clamp(anchor);
    this.head = clamp(head);
    this.showBlock();
  }

  /** A press in a cell: shift extends a block from the cell being edited; a drag selects one. */
  private startSelect(e: MouseEvent, cell: HTMLElement) {
    const p = this.pos(cell);
    const focused = this.focusedCell();
    if (e.shiftKey && (this.anchor || focused)) {
      e.preventDefault();
      this.selectBlock(this.anchor ?? focused!, p);
      return;
    }
    this.clearBlock();
    this.anchor = p;
    this.head = p;
    const move = (ev: MouseEvent) => {
      const over = (document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null)?.closest<HTMLElement>("td, th");
      if (!over || !this.table.contains(over)) return;
      const q = this.pos(over);
      if (q.row === this.head?.row && q.col === this.head?.col) {
        if (this.isBlock()) this.showBlock();
        return;
      }
      this.selectBlock(this.anchor ?? p, q);
    };
    const up = () => {
      window.removeEventListener("mousemove", move, true);
      window.removeEventListener("mouseup", up, true);
      if (!this.isBlock()) this.anchor = this.head = null;
      // The browser keeps extending the text selection in the first cell through the drag.
      else requestAnimationFrame(() => getSelection()?.collapseToStart());
    };
    window.addEventListener("mousemove", move, true);
    window.addEventListener("mouseup", up, true);
  }

  /** The selected block's cells as Markdown, row by row. */
  private blockCells(): string[][] {
    const r = this.rect();
    if (!r) return [];
    const out: string[][] = [];
    for (let row = r.top; row <= r.bottom; row++) out.push(this.model.rows[row].slice(r.left, r.right + 1));
    return out;
  }

  /**
   * Copies the selected block: tab-separated shown text, which other apps and spreadsheets
   * read as cells. Returns that text (null when no block is selected).
   */
  copyBlock(): string | null {
    if (!this.isBlock()) return null;
    const raw = this.blockCells();
    const tsv = cellsToTsv(raw.map((r) => r.map(plainText)));
    copiedCells = { tsv, raw };
    return tsv;
  }

  /** Empties the selected block's cells. */
  clearBlockCells() {
    const r = this.rect();
    if (!r) return;
    let m = this.model;
    for (let row = r.top; row <= r.bottom; row++) for (let col = r.left; col <= r.right; col++) m = setCell(m, row, col, "");
    this.commit(m);
    this.showBlock();
  }

  /** Runs a formatting command over the whole text of each cell in the selected block. */
  formatBlockCells(cmd: Command) {
    const r = this.rect();
    if (!r) return;
    let m = this.model;
    for (let row = r.top; row <= r.bottom; row++)
      for (let col = r.left; col <= r.right; col++) {
        const raw = m.rows[row]?.[col] ?? "";
        if (!raw) continue;
        const scratch = new EditorView({ state: EditorState.create({ doc: raw, selection: EditorSelection.range(0, raw.length) }) });
        cmd(scratch);
        const out = scratch.state.doc.toString();
        scratch.destroy();
        if (out !== raw) m = setCell(m, row, col, out);
      }
    if (m !== this.model) this.commit(m);
    this.showBlock();
  }

  /**
   * Pastes cells from tab-separated text at the selected block (or the cell being edited),
   * adding rows and columns as needed. One value pasted into a block fills all of it.
   * Text copied from a Jotsy table comes back with its formatting.
   */
  pasteBlock(text: string, at?: Pos) {
    const norm = text.replace(/\r\n?/g, "\n").replace(/\n$/, "");
    const grid = copiedCells && copiedCells.tsv === norm ? copiedCells.raw : tsvToCells(norm);
    const r = this.rect();
    const start = r ? { row: r.top, col: r.left } : (at ?? this.focusedCell());
    if (!start || !grid.length) return;
    let m = this.model;
    const fill = r && this.isBlock() && grid.length === 1 && grid[0].length === 1;
    const rows = fill ? r!.bottom - r!.top + 1 : grid.length;
    const cols = fill ? r!.right - r!.left + 1 : Math.max(...grid.map((g) => g.length));
    while (m.rows.length < start.row + rows) m = insertRow(m, m.rows.length);
    while (m.align.length < start.col + cols) m = insertColumn(m, m.align.length);
    for (let i = 0; i < rows; i++) {
      for (let j = 0; j < cols; j++) {
        const value = fill ? grid[0][0] : grid[i]?.[j];
        if (value !== undefined) m = setCell(m, start.row + i, start.col + j, value);
      }
    }
    this.commit(m, { ...start, caret: "end" });
    this.selectBlock(start, { row: start.row + rows - 1, col: start.col + cols - 1 });
  }

  private onCopy(e: ClipboardEvent, cut: boolean) {
    const tsv = this.copyBlock();
    if (tsv === null) return;
    e.preventDefault();
    e.clipboardData?.setData("text/plain", tsv);
    if (cut) this.clearBlockCells();
  }

  private onKey(e: KeyboardEvent) {
    const cell = (e.target as HTMLElement).closest<HTMLElement>("td, th");
    if (!cell || !cell.dataset.row) return;
    const row = Number(cell.dataset.row);
    const col = Number(cell.dataset.col);
    const rows = this.model.rows.length;
    const cols = this.model.align.length;
    const done = () => {
      e.preventDefault();
      e.stopPropagation();
    };

    const id = hotkeys.command(comboOf(e));
    const format = id && cellKeyCommands[id];
    if (format) {
      if (this.isBlock()) return;
      done();
      const sel = caretOffset(cell);
      if (sel) this.formatCell(cell, format, sel);
      return;
    }

    if ((e.ctrlKey || e.metaKey) && !e.altKey) {
      // Letters by their physical key, so shortcuts work in any keyboard layout.
      const k = /^Key[A-Z]$/.test(e.code) ? e.code.slice(3).toLowerCase() : e.key.toLowerCase();
      // A selected block has no text selection, so the browser sends no copy / cut event.
      if ((k === "c" || k === "x") && !e.shiftKey && this.isBlock()) {
        done();
        const tsv = this.copyBlock()!;
        if (k === "x") this.clearBlockCells();
        void copyText(tsv).catch((err) => console.error(err));
        return;
      }
      if (k === "z" && !e.shiftKey) (done(), this.clearBlock(), undo(this.view));
      else if ((k === "z" && e.shiftKey) || k === "y") (done(), this.clearBlock(), redo(this.view));
      return;
    }
    if (e.altKey) return;

    // With a block of cells selected: Delete empties it, Shift+arrows resize it, Escape lets
    // go of it; anything else lets go of it and works in the cell being edited.
    if (this.isBlock()) {
      if (e.key === "Delete" || e.key === "Backspace") {
        done();
        this.clearBlockCells();
        return;
      }
      if (e.key === "Escape") {
        done();
        this.clearBlock();
        return;
      }
      const step: Record<string, [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
      if (e.shiftKey && step[e.key]) {
        done();
        const [dr, dc] = step[e.key];
        this.selectBlock(this.anchor!, { row: this.head!.row + dr, col: this.head!.col + dc });
        return;
      }
      if (!["Shift", "Control", "Alt", "Meta"].includes(e.key)) this.clearBlock();
    }
    // Shift+arrow at the edge of a cell's text starts a block with the next cell.
    if (e.shiftKey && ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key)) {
      const o = caretOffset(cell);
      const n = cell.textContent?.length ?? 0;
      const atEdge =
        e.key === "ArrowUp"
          ? this.onFirstLine(cell)
          : e.key === "ArrowDown"
            ? this.onLastLine(cell)
            : e.key === "ArrowLeft"
              ? o?.start === 0
              : o?.end === n;
      if (atEdge) {
        const [dr, dc] = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[e.key]!;
        const next = { row: row + dr, col: col + dc };
        if (next.row >= 0 && next.row < rows && next.col >= 0 && next.col < cols) {
          done();
          this.selectBlock({ row, col }, next);
        }
        return;
      }
    }

    const off = caretOffset(cell);
    const len = cell.textContent?.length ?? 0;
    const collapsed = off !== null && off.start === off.end;

    switch (e.key) {
      case "Tab":
        done();
        if (e.shiftKey) {
          if (col > 0) this.focusCell(row, col - 1, "all");
          else if (row > 0) this.focusCell(row - 1, cols - 1, "all");
        } else if (col < cols - 1) this.focusCell(row, col + 1, "all");
        else if (row < rows - 1) this.focusCell(row + 1, 0, "all");
        else this.commit(insertRow(this.model, rows), { row: rows, col: 0 });
        return;
      case "Enter":
        done();
        // Shift+Enter breaks the line inside the cell; the row grows taller.
        if (e.shiftKey) this.insertBreak(cell);
        else if (row < rows - 1) this.focusCell(row + 1, col, "end");
        else this.commit(insertRow(this.model, rows), { row: rows, col });
        return;
      case "Escape":
        done();
        this.leave("down");
        return;
      // In a cell of several lines the arrows walk its lines first.
      case "ArrowUp":
        if (e.shiftKey || !this.onFirstLine(cell)) return;
        done();
        if (row > 0) this.focusCell(row - 1, col, "end");
        else this.leave("up");
        return;
      case "ArrowDown":
        if (e.shiftKey || !this.onLastLine(cell)) return;
        done();
        if (row < rows - 1) this.focusCell(row + 1, col, "end");
        else this.leave("down");
        return;
      case "ArrowLeft":
        if (e.shiftKey || !collapsed || off!.start > 0) return;
        done();
        if (col > 0) this.focusCell(row, col - 1, "end");
        else if (row > 0) this.focusCell(row - 1, cols - 1, "end");
        else this.leave("up");
        return;
      case "ArrowRight":
        if (e.shiftKey || !collapsed || off!.end < len) return;
        done();
        if (col < cols - 1) this.focusCell(row, col + 1, "start");
        else if (row < rows - 1) this.focusCell(row + 1, 0, "start");
        else this.leave("down");
        return;
    }
  }

  /** Back to the text above or below the table (a blank line is added when there is none). */
  leave(dir: "up" | "down") {
    const r = this.range();
    if (!r) return;
    const doc = this.view.state.doc;
    if (dir === "down") {
      const last = doc.lineAt(r.to);
      if (last.number < doc.lines) this.view.dispatch({ selection: { anchor: doc.line(last.number + 1).from }, scrollIntoView: true });
      else this.view.dispatch({ changes: { from: r.to, insert: "\n" }, selection: { anchor: r.to + 1 }, scrollIntoView: true });
    } else {
      const first = doc.lineAt(r.from);
      if (first.number > 1) this.view.dispatch({ selection: { anchor: doc.line(first.number - 1).to }, scrollIntoView: true });
      else this.view.dispatch({ changes: { from: 0, insert: "\n" }, selection: { anchor: 0 }, scrollIntoView: true });
    }
    this.view.focus();
  }

  // ----- Menu actions -----

  target(cell: HTMLElement | null): TableTarget {
    const row = cell?.dataset.row ? Number(cell.dataset.row) : 0;
    const col = cell?.dataset.col ? Number(cell.dataset.col) : 0;
    const block = this.blockAtMenu && this.isBlock();
    // Clicking a menu item takes the focus out of the table, which lets go of the block before
    // the item runs: the block as it was when the menu opened is put back first, and the focus
    // returns to the table so the block goes again once something else is clicked.
    const saved = block ? { anchor: this.anchor!, head: this.head! } : null;
    const onBlock = <T>(run: () => T): T | undefined => {
      if (!saved) return undefined;
      const cell = this.cell(saved.anchor.row, saved.anchor.col);
      if (cell && document.activeElement !== cell) cell.focus({ preventScroll: true });
      if (!this.isBlock()) this.selectBlock(saved.anchor, saved.head);
      return run();
    };
    const editing = !block && !!cell && this.editingAtMenu && cell === document.activeElement;
    // The cell's selection when the menu opened (in its shown text): clicking the menu
    // takes the focus away.
    const sel = (editing && caretOffset(cell!)) || { start: 0, end: 0 };
    const text = cell?.dataset.raw ?? "";
    const { map } = visibleText(parseInline(text));
    const rawSel = {
      start: toRawStart(map, sel.start, text.length),
      end: sel.end > sel.start ? toRawEnd(map, sel.end) : toRawStart(map, sel.start, text.length),
    };
    const m = () => this.model;
    /** After a change, the cell being edited (wherever it moved) keeps the focus. */
    const stay = (r: number, c: number) => (editing ? { row: r, col: c } : undefined);
    return {
      row,
      col,
      rows: m().rows.length,
      cols: m().align.length,
      align: m().align[col] ?? null,
      editing,
      selectedText: (cell?.textContent ?? "").slice(sel.start, sel.end),
      cellText: text,
      selection: rawSel,
      restoreSelection: () => {
        const el = this.cell(row, col);
        if (!el) return;
        el.focus({ preventScroll: true });
        placeCaret(el, sel.start, sel.end);
      },
      replaceSelection: (insert) => {
        const el = this.cell(row, col);
        if (!el) return;
        el.focus({ preventScroll: true });
        placeCaret(el, sel.start, sel.end);
        const line = insert.replace(/\s*\r?\n\s*/g, " ");
        document.execCommand(line ? "insertText" : "delete", false, line);
      },
      selectAll: () => this.focusCell(row, col, "all"),
      insertRow: (below) => {
        const at = below ? row + 1 : Math.max(1, row);
        this.commit(insertRow(m(), at), { row: at, col });
      },
      insertColumn: (right) => {
        const at = right ? col + 1 : col;
        this.commit(insertColumn(m(), at), { row, col: at });
      },
      moveRow: (dir) => this.commit(moveRow(m(), row, dir), stay(row + dir, col)),
      moveColumn: (dir) => this.commit(moveColumn(m(), col, dir), stay(row, col + dir)),
      duplicateRow: () => this.commit(duplicateRow(m(), row), stay(row + 1, col)),
      duplicateColumn: () => this.commit(duplicateColumn(m(), col), stay(row, col + 1)),
      deleteRow: () => {
        const next = deleteRow(m(), row);
        this.commit(next, stay(Math.min(row, next.rows.length - 1), col));
      },
      deleteColumn: () => {
        const next = deleteColumn(m(), col);
        this.commit(next, stay(row, Math.min(col, next.align.length - 1)));
      },
      setAlign: (a) => this.commit(setAlign(m(), col, a), stay(row, col)),
      sort: (desc) => this.commit(sortByColumn(m(), col, desc), stay(row, col)),
      deleteTable: () => this.deleteTable(),
      format: (cmd) => {
        const el = this.cell(row, col);
        if (el) this.formatCell(el, cmd, sel);
      },
      block,
      copyBlock: () => (onBlock(() => this.copyBlock()) as string | null) ?? "",
      clearBlockCells: () => onBlock(() => this.clearBlockCells()),
      formatBlockCells: (cmd) => onBlock(() => this.formatBlockCells(cmd)),
      pasteBlock: (t) => onBlock(() => this.pasteBlock(t, { row, col })),
    };
  }

  private deleteTable() {
    const r = this.range();
    if (!r) return;
    const doc = this.view.state.doc;
    const from = r.to < doc.length ? r.from : Math.max(0, r.from - 1);
    const to = r.to < doc.length ? r.to + 1 : r.to;
    this.view.dispatch({ changes: { from, to }, selection: { anchor: from }, scrollIntoView: true, userEvent: "delete" });
    this.view.focus();
  }
}

/** What the right-click menu can do with the table and the cell under the pointer. */
export interface TableTarget {
  row: number;
  col: number;
  rows: number;
  cols: number;
  align: Align;
  /** The right-click was in the cell being edited: its menu has the clipboard items. */
  editing: boolean;
  selectedText: string;
  /** The cell's Markdown and its selection in it, as when the menu opened. */
  cellText: string;
  selection: { start: number; end: number };
  /** The right-click was in a block of selected cells: clipboard items act on the block. */
  block: boolean;
  /** Copies the block (see copyBlock) and returns its tab-separated text. */
  copyBlock(): string;
  clearBlockCells(): void;
  /** Runs a formatting command over all the text of each cell in the selected block. */
  formatBlockCells(cmd: Command): void;
  pasteBlock(text: string): void;
  /** Puts text in place of the cell's selection as it was when the menu opened. */
  replaceSelection(text: string): void;
  /** Focuses the cell again with that selection. */
  restoreSelection(): void;
  /** Runs an editor formatting command (bold, highlight, clear…) on the cell's selection. */
  format(cmd: (view: EditorView) => boolean): void;
  deleteTable(): void;
  selectAll(): void;
  insertRow(below: boolean): void;
  insertColumn(right: boolean): void;
  moveRow(dir: -1 | 1): void;
  moveColumn(dir: -1 | 1): void;
  duplicateRow(): void;
  duplicateColumn(): void;
  deleteRow(): void;
  deleteColumn(): void;
  setAlign(a: Align): void;
  sort(desc: boolean): void;
}

/** The table (and cell) under a right-click, if any. */
export function tableTargetAt(e?: MouseEvent): TableTarget | null {
  const t = e?.target as HTMLElement | null;
  const wrap = t?.closest?.<HTMLElement>(".cm-table-wrap");
  const tv = wrap && tableViews.get(wrap);
  return tv ? tv.target(t!.closest<HTMLElement>("td, th")) : null;
}

/** The live editor of the rendered table that starts at `from`. */
function tableViewAt(view: EditorView, from: number): TableView | null {
  for (const el of Array.from(view.contentDOM.querySelectorAll<HTMLElement>(".cm-table-wrap"))) {
    const tv = tableViews.get(el);
    if (tv?.range()?.from === from) return tv;
  }
  return null;
}

/** Focuses a cell of the table ending on the line above the cursor (right after inserting one). */
export function focusTableAbove(view: EditorView, caret: Caret = "all") {
  const line = view.state.doc.lineAt(view.state.selection.main.head);
  if (line.number < 2) return;
  const t = tableAt(view.state, view.state.doc.line(line.number - 1).from);
  if (t) tableViewAt(view, t.from)?.focusCell(0, 0, caret);
}

// ---------- Keys from the text into a table ----------

/** The rendered table right after (dir 1) or before (dir -1) the cursor's line. */
function adjacentTable(view: EditorView, dir: 1 | -1): TableView | null {
  const { state } = view;
  const sel = state.selection.main;
  if (!sel.empty || state.selection.ranges.length > 1) return null;
  const line = state.doc.lineAt(sel.head);
  const n = line.number + dir;
  if (n < 1 || n > state.doc.lines) return null;
  const t = tableAt(state, state.doc.line(n).from);
  if (!t) return null;
  return tableViewAt(view, t.from);
}

/** ArrowDown / ArrowUp that would leave the line step into the table next to it, not onto its Markdown. */
function arrowInto(view: EditorView, dir: 1 | -1): boolean {
  const sel = view.state.selection.main;
  const tv = adjacentTable(view, dir);
  if (!tv) return false;
  const moved = view.moveVertically(sel, dir === 1);
  if (view.state.doc.lineAt(moved.head).number === view.state.doc.lineAt(sel.head).number) return false;
  tv.focusCell(dir === 1 ? 0 : tv.size().rows - 1, 0, "end");
  return true;
}

/**
 * Backspace at the start of the line under a table, or Delete at the end of the line above it,
 * goes into the table instead of joining that line onto its Markdown.
 */
function joinInto(view: EditorView, dir: 1 | -1): boolean {
  const sel = view.state.selection.main;
  const line = view.state.doc.lineAt(sel.head);
  if (dir === -1 ? sel.head !== line.from : sel.head !== line.to) return false;
  const tv = adjacentTable(view, dir);
  if (!tv) return false;
  const { rows, cols } = tv.size();
  if (dir === -1) tv.focusCell(rows - 1, cols - 1, "end");
  else tv.focusCell(0, 0, "start");
  return true;
}

/**
 * A click beside a table (in the margin, left or right of it) goes into the nearest cell of
 * the row at that height, instead of putting the editor's caret on the table's Markdown.
 */
const clickBeside = EditorView.domEventHandlers({
  mousedown(e, view) {
    if (e.button !== 0 || (e.target as HTMLElement).closest?.(".cm-table-wrap")) return false;
    for (const el of Array.from(view.contentDOM.querySelectorAll<HTMLElement>(".cm-table-wrap"))) {
      const box = el.getBoundingClientRect();
      if (e.clientY < box.top || e.clientY > box.bottom) continue;
      const tv = tableViews.get(el);
      if (!tv) return false;
      e.preventDefault();
      tv.focusNearest(e.clientX, e.clientY);
      return true;
    }
    return false;
  },
});

export const tableKeys = Prec.high(
  keymap.of([
    { key: "ArrowDown", run: (v) => arrowInto(v, 1) },
    { key: "ArrowUp", run: (v) => arrowInto(v, -1) },
    { key: "Backspace", run: (v) => joinInto(v, -1) },
    { key: "Delete", run: (v) => joinInto(v, 1) },
  ]),
);

export const tableEvents: Extension = [tableKeys, clickBeside];
