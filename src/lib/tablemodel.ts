// GFM tables as data: parsing the Markdown into rows of cells and writing it back, with the
// columns padded so the raw text stays readable in other editors too.

import { colorDot } from "./highlights";

export type Align = "left" | "center" | "right" | null;

export interface TableModel {
  /** One entry per column. */
  align: Align[];
  /** Row 0 is the header. Every row has one cell per column. */
  rows: string[][];
}

/** Splits one table line into its cells: outer pipes dropped, `\|` kept as a literal pipe. */
export function splitRow(line: string): string[] {
  let s = line.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1);
  const cells: string[] = [];
  let cur = "";
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "\\" && s[i + 1] === "|") {
      cur += "|";
      i++;
    } else if (ch === "|") {
      cells.push(cur.trim());
      cur = "";
    } else cur += ch;
  }
  cells.push(cur.trim());
  return cells;
}

function parseAlign(cell: string): Align {
  const left = cell.startsWith(":");
  const right = cell.endsWith(":");
  return left && right ? "center" : right ? "right" : left ? "left" : null;
}

/** Reads a table's Markdown (header, delimiter row, body rows). Short rows are padded with empty cells. */
export function parseTable(text: string): TableModel {
  const lines = text.split("\n").filter((l) => l.trim());
  const header = splitRow(lines[0] ?? "");
  const delim = lines.length > 1 ? splitRow(lines[1]) : [];
  const body = lines.slice(2).map(splitRow);
  // No cell is ever dropped: a row longer than the header widens the table.
  const cols = Math.max(header.length, ...body.map((r) => r.length), 1);
  const pad = (r: string[]) => [...r, ...Array(cols - r.length).fill("")];
  return {
    align: Array.from({ length: cols }, (_, i) => parseAlign(delim[i] ?? "")),
    rows: [pad(header), ...body.map(pad)],
  };
}

/** A cell's text as written in the file: one line, pipes escaped. */
function escapeCell(text: string): string {
  return text.replace(/\r?\n/g, " ").replace(/\|/g, "\\|").trim();
}

/** Writes a table back as Markdown, columns padded to a common width. No trailing newline. */
export function serializeTable(model: TableModel): string {
  const cols = model.align.length;
  const rows = model.rows.map((r) => Array.from({ length: cols }, (_, i) => escapeCell(r[i] ?? "")));
  const widths = Array.from({ length: cols }, (_, i) => Math.max(3, ...rows.map((r) => r[i].length)));
  const line = (cells: string[]) => "| " + cells.join(" | ") + " |";
  const padCell = (text: string, i: number) => {
    const extra = widths[i] - text.length;
    if (model.align[i] === "right") return " ".repeat(extra) + text;
    if (model.align[i] === "center") return " ".repeat(Math.floor(extra / 2)) + text + " ".repeat(Math.ceil(extra / 2));
    return text + " ".repeat(extra);
  };
  const delim = model.align.map((a, i) => {
    const w = widths[i];
    if (a === "center") return ":" + "-".repeat(w - 2) + ":";
    if (a === "right") return "-".repeat(w - 1) + ":";
    if (a === "left") return ":" + "-".repeat(w - 1);
    return "-".repeat(w);
  });
  return [
    line(rows[0].map(padCell)),
    line(delim),
    ...rows.slice(1).map((r) => line(r.map(padCell))),
  ].join("\n");
}

const clone = (m: TableModel): TableModel => ({ align: [...m.align], rows: m.rows.map((r) => [...r]) });

/** A new empty body row at `index` (1 = right under the header). */
export function insertRow(m: TableModel, index: number): TableModel {
  const out = clone(m);
  out.rows.splice(Math.max(1, index), 0, Array(m.align.length).fill(""));
  return out;
}

/** Removes body row `index`; the header stays. */
export function deleteRow(m: TableModel, index: number): TableModel {
  if (index < 1 || index >= m.rows.length) return m;
  const out = clone(m);
  out.rows.splice(index, 1);
  return out;
}

/** A new empty column at `index`. */
export function insertColumn(m: TableModel, index: number): TableModel {
  const out = clone(m);
  out.align.splice(index, 0, null);
  for (const r of out.rows) r.splice(index, 0, "");
  return out;
}

/** Removes column `index`; the last column always stays. */
export function deleteColumn(m: TableModel, index: number): TableModel {
  if (m.align.length < 2) return m;
  const out = clone(m);
  out.align.splice(index, 1);
  for (const r of out.rows) r.splice(index, 1);
  return out;
}

/** Moves body row `index` one place up (-1) or down (1); the header never moves. */
export function moveRow(m: TableModel, index: number, dir: -1 | 1): TableModel {
  const to = index + dir;
  if (index < 1 || to < 1 || to >= m.rows.length) return m;
  const out = clone(m);
  [out.rows[index], out.rows[to]] = [out.rows[to], out.rows[index]];
  return out;
}

/** Moves column `index` one place left (-1) or right (1), with its alignment. */
export function moveColumn(m: TableModel, index: number, dir: -1 | 1): TableModel {
  const to = index + dir;
  if (to < 0 || to >= m.align.length) return m;
  const out = clone(m);
  [out.align[index], out.align[to]] = [out.align[to], out.align[index]];
  for (const r of out.rows) [r[index], r[to]] = [r[to], r[index]];
  return out;
}

/** A copy of body row `index`, right under it. */
export function duplicateRow(m: TableModel, index: number): TableModel {
  if (index < 1 || index >= m.rows.length) return m;
  const out = clone(m);
  out.rows.splice(index + 1, 0, [...m.rows[index]]);
  return out;
}

/** A copy of column `index`, right of it. */
export function duplicateColumn(m: TableModel, index: number): TableModel {
  const out = clone(m);
  out.align.splice(index + 1, 0, m.align[index]);
  for (const r of out.rows) r.splice(index + 1, 0, r[index]);
  return out;
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/**
 * Body rows sorted by column `col`, A to Z (or Z to A when `desc`). Numbers sort by value
 * ("$2" before "$12"); empty cells always go last. Equal rows keep their order.
 */
export function sortByColumn(m: TableModel, col: number, desc = false): TableModel {
  const out = clone(m);
  const body = out.rows.slice(1);
  body.sort((a, b) => {
    const x = a[col].trim();
    const y = b[col].trim();
    if (!x || !y) return (x ? 0 : 1) - (y ? 0 : 1);
    return desc ? collator.compare(y, x) : collator.compare(x, y);
  });
  out.rows = [out.rows[0], ...body];
  return out;
}

export function setAlign(m: TableModel, col: number, align: Align): TableModel {
  const out = clone(m);
  out.align[col] = align;
  return out;
}

export function setCell(m: TableModel, row: number, col: number, text: string): TableModel {
  const out = clone(m);
  out.rows[row][col] = text.replace(/\r?\n/g, " ");
  return out;
}

/** The Markdown for a new two-column table with one empty row. */
export const NEW_TABLE = serializeTable({ align: [null, null], rows: [["Column 1", "Column 2"], ["", ""]] });

// ---------- Inline markup in cells ----------

type MarkKind = "strong" | "em" | "strongem" | "s" | "code" | "hl" | "comment" | "link";

/** A cell's inline Markdown as a tree: runs of visible text and the marks around them. */
export type InlineNode =
  | { type: "text"; text: string; /** Where text[0] sits in the cell's Markdown. */ from: number }
  /** A line break inside the cell, written as <br> (a table row is one line in the file). */
  | { type: "br"; from: number }
  | { type: "mark"; kind: MarkKind; open: string; close: string; color?: string; children: InlineNode[] };

/** A line break in a cell's Markdown. */
export const BR = "<br>";
const BR_RE = /^<br\s*\/?>/i;

/** Paired marks, longest first so "***" isn't read as "**" + "*". */
const PAIRS: [string, MarkKind][] = [
  ["***", "strongem"],
  ["**", "strong"],
  ["~~", "s"],
  ["==", "hl"],
  ["%%", "comment"],
  ["*", "em"],
  ["_", "em"],
];

const LINK_RE = /^\[([^\]]+)\]\(([^)\s]+)\)/;

/** Where the closing `d` of a pair opened at `start` (its text from `inner`) is, or -1. */
function closingMark(raw: string, d: string, inner: number): number {
  for (let j = raw.indexOf(d, inner + 1); j >= 0; j = raw.indexOf(d, j + 1)) {
    if (d !== "%%" && d !== "==" && /\s/.test(raw[j - 1])) continue;
    // A single "*" or "_" that is part of a longer run closes nothing here.
    if (d.length === 1 && raw[j + 1] === d) {
      j++;
      continue;
    }
    if (d === "_" && /\w/.test(raw[j + 1] ?? "")) continue;
    return j;
  }
  return -1;
}

/**
 * Reads a cell's inline Markdown: code, links, bold, italic, strikethrough, highlight (with
 * its color dot) and comments. Anything else is text, shown as written.
 */
export function parseInline(raw: string, base = 0): InlineNode[] {
  const out: InlineNode[] = [];
  let buf = "";
  let bufFrom = base;
  const flush = () => {
    if (buf) out.push({ type: "text", text: buf, from: bufFrom });
    buf = "";
  };
  let i = 0;
  while (i < raw.length) {
    if (raw[i] === "<") {
      const m = BR_RE.exec(raw.slice(i));
      if (m) {
        flush();
        out.push({ type: "br", from: base + i });
        i += m[0].length;
        continue;
      }
    }
    if (raw[i] === "`") {
      const j = raw.indexOf("`", i + 1);
      if (j > i + 1) {
        flush();
        out.push({ type: "mark", kind: "code", open: "`", close: "`", children: [{ type: "text", text: raw.slice(i + 1, j), from: base + i + 1 }] });
        i = j + 1;
        continue;
      }
    }
    if (raw[i] === "[") {
      const m = LINK_RE.exec(raw.slice(i));
      if (m) {
        flush();
        out.push({ type: "mark", kind: "link", open: "[", close: `](${m[2]})`, children: parseInline(m[1], base + i + 1) });
        i += m[0].length;
        continue;
      }
    }
    let matched = false;
    for (const [d, kind] of PAIRS) {
      if (!raw.startsWith(d, i)) continue;
      const inner = i + d.length;
      if (inner >= raw.length || /\s/.test(raw[inner])) continue;
      if (d === "_" && i > 0 && /\w/.test(raw[i - 1])) continue;
      const j = closingMark(raw, d, inner);
      if (j < 0) continue;
      flush();
      let open = d;
      let start = inner;
      let color: string | undefined;
      if (kind === "hl") {
        const c = colorDot(raw.slice(inner, j));
        if (c) {
          open += c.dot;
          start += c.dot.length;
          color = c.key;
        }
      }
      out.push({ type: "mark", kind, open, close: d, color, children: parseInline(raw.slice(start, j), base + start) });
      i = j + d.length;
      matched = true;
      break;
    }
    if (matched) continue;
    if (!buf) bufFrom = base + i;
    buf += raw[i];
    i++;
  }
  flush();
  return out;
}

/**
 * The text a cell shows, and for each of its characters where that character sits in the
 * cell's Markdown (to map a selection in the shown text onto the file and back).
 */
export function visibleText(nodes: InlineNode[]): { text: string; map: number[] } {
  let text = "";
  const map: number[] = [];
  const walk = (ns: InlineNode[]) => {
    for (const n of ns) {
      if (n.type === "text") {
        text += n.text;
        for (let k = 0; k < n.text.length; k++) map.push(n.from + k);
      } else if (n.type === "br") {
        // Shown as one "\n" character, mapped onto the start of its <br>.
        text += "\n";
        map.push(n.from);
      } else walk(n.children);
    }
  };
  walk(nodes);
  return { text, map };
}

/** The Markdown position of a selection start at shown offset `v`. */
export function toRawStart(map: number[], v: number, rawLength: number): number {
  if (v < map.length) return map[v];
  return map.length ? map[map.length - 1] + 1 : rawLength;
}

/** The Markdown position of a selection end at shown offset `v`. */
export function toRawEnd(map: number[], v: number): number {
  if (v > 0) return map[v - 1] + 1;
  return map.length ? map[0] : 0;
}

/** The shown offset of Markdown position `r`. */
export function toVisible(map: number[], r: number): number {
  let n = 0;
  while (n < map.length && map[n] < r) n++;
  return n;
}

/** The text a cell shows for its Markdown. */
export function plainText(raw: string): string {
  return visibleText(parseInline(raw)).text;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const TAGS: Record<MarkKind, [string, string]> = {
  strong: ["<strong", "</strong>"],
  em: ["<em", "</em>"],
  strongem: ["<strong", "</strong>"],
  s: ["<s", "</s>"],
  code: ['<code class="cm-table-code"', "</code>"],
  hl: ['<span class="cm-hl"', "</span>"],
  comment: ['<span class="cm-comment"', "</span>"],
  link: ['<span class="cm-table-link"', "</span>"],
};

function nodesHtml(nodes: InlineNode[]): string {
  return nodes
    .map((n) => {
      if (n.type === "text") return esc(n.text);
      // A newline in the text (cells keep white space), so offsets count it as one character.
      if (n.type === "br") return "\n";
      let [open, close] = TAGS[n.kind];
      if (n.kind === "hl" && n.color) open = `<span class="cm-hl cm-hl-${n.color}"`;
      let inner = nodesHtml(n.children);
      if (n.kind === "strongem") inner = `<em>${inner}</em>`;
      // The marks ride on the element, so the edited cell can be written back as Markdown.
      return `${open} data-open="${esc(n.open)}" data-close="${esc(n.close)}">${inner}${close}`;
    })
    .join("");
}

/** A cell's Markdown as HTML: formatting shown, marks hidden (kept as data-open / data-close). */
export function renderInline(raw: string): string {
  const nodes = parseInline(raw);
  // A break at the very end shows no new line on its own: a display-only <br> makes room for it.
  const tail = nodes.at(-1)?.type === "br" ? '<br class="cm-cell-tail">' : "";
  return nodesHtml(nodes) + tail;
}

// ---------- Blocks of cells (copy and paste) ----------

/** Cells as tab-separated lines, the way spreadsheets put them on the clipboard. */
export function cellsToTsv(rows: string[][]): string {
  return rows.map((r) => r.map((c) => c.replace(/[\t\r\n]+/g, " ")).join("\t")).join("\n");
}

/** Tab-separated (or plain multi-line) text as rows of cells. */
export function tsvToCells(text: string): string[][] {
  const lines = text.replace(/\r\n?/g, "\n").replace(/\n$/, "").split("\n");
  return lines.map((l) => l.split("\t").map((c) => c.trim()));
}
