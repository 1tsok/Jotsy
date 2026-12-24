// CodeMirror 6 setup: plain-text editing with Markdown highlighting
// (no live preview), plus formatting commands used by the context menu.

import { EditorState, EditorSelection, Prec, Annotation, Compartment, Facet, type ChangeSpec, type Extension, type SelectionRange, type Text, type Transaction } from "@codemirror/state";
import {
  EditorView,
  keymap,
  drawSelection,
  placeholder,
  ViewPlugin,
  type Command,
  type ViewUpdate,
} from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentWithTab, insertNewlineAndIndent } from "@codemirror/commands";
import { search, searchKeymap, highlightSelectionMatches, openSearchPanel, searchPanelOpen, selectNextOccurrence } from "@codemirror/search";
import { mount, unmount } from "svelte";
import FindPanel from "./components/FindPanel.svelte";
import { nextHit, previousHit } from "./hits";
import { HighlightStyle, syntaxHighlighting, syntaxTree, indentUnit } from "@codemirror/language";
import { markdown, markdownLanguage, insertNewlineContinueMarkup } from "@codemirror/lang-markdown";
import { languages } from "@codemirror/language-data";
import { tags as t } from "@lezer/highlight";
import { liveMarks, INDENT_PX, inInlineCode, CALLOUT_COLORS } from "./livemarks";
import { videoPaste } from "./links";
import { htmlListPaste } from "./pastehtml";
import { savedTextFacet } from "./changemarks";
import { bookmarkedLines, nextBookmark, prevBookmark, setBookmarks, toggleBookmark } from "./bookmarks";
import { minimap, minimapHighlighter } from "./minimap";
import { autoLanguage, wrapInCodeBlock } from "./codelang";
import { calloutCompletion } from "./calloutcomplete";
import { NEW_TABLE } from "./tablemodel";
import { setCellKeyCommands } from "./tables";
import { SHOT_DONE_MARK } from "./notes";
import { colorDot, dotOf, type HighlightColor } from "./highlights";
import { codeFile, languageParts, formatJson, indentSource, isCode } from "./codefile";
import { changeCase, joinLines, removeDuplicateLines, removeEmptyLines, sortLinesAsc, sortLinesDesc } from "./lines";
import { api, baseName, isMarkdownFile } from "./api";
import { comboOf, hotkeys, type CommandId } from "./hotkeys.svelte";
import { imageMarkdown, isStorableImage, newImageStem, saveImage } from "./attachments";
import { diffMarks } from "./diffview";

/** Marks transactions copied from the other pane of a split, so they aren't echoed back. */
export const syncAnnotation = Annotation.define<boolean>();

// ---------- Inline formatting ----------

/** Number of `ch` characters in a row ending at `pos` (dir -1) or starting at it (dir 1), up to 3. */
function runLength(state: EditorState, pos: number, ch: string, dir: 1 | -1): number {
  let n = 0;
  while (n < 3) {
    const at = dir < 0 ? pos - n - 1 : pos + n;
    if (at < 0 || at >= state.doc.length || state.sliceDoc(at, at + 1) !== ch) break;
    n++;
  }
  return n;
}

/**
 * Whether from..to already sits inside `open`/`close`. Asterisks count as a run: `*` is
 * italic in runs of 1 or 3, `**` bold in runs of 2 or 3, so italic on **bold** adds a
 * mark (***bold***) instead of stripping one star off the bold.
 */
function isWrapped(state: EditorState, from: number, to: number, open: string, close: string): boolean {
  if (open === "*" || open === "**") {
    const a = runLength(state, from, "*", -1);
    const b = runLength(state, to, "*", 1);
    const has = (n: number) => (open === "*" ? n === 1 || n === 3 : n >= 2);
    return has(a) && has(b);
  }
  return state.sliceDoc(from - open.length, from) === open && state.sliceDoc(to, to + close.length) === close;
}

/** Wraps each selection in `open`/`close`, or unwraps if already wrapped. */
export function wrapWith(open: string, close = open): Command {
  return (view) => {
    const { state } = view;
    const tr = state.changeByRange((r) => {
      if (state.doc.lineAt(r.from).number !== state.doc.lineAt(r.to).number) {
        return open === "`" ? fenceLines(state, r) : wrapLines(state, r, open, close);
      }
      // No selection: format (or unformat) the word under the cursor.
      // Off a word, the empty marks go in and typing continues inside them.
      if (r.empty) {
        const word = state.wordAt(r.head);
        if (word) {
          const unwrap = isWrapped(state, word.from, word.to, open, close);
          const changes = unwrap
            ? [
                { from: word.from - open.length, to: word.from },
                { from: word.to, to: word.to + close.length },
              ]
            : [
                { from: word.from, insert: open },
                { from: word.to, insert: close },
              ];
          return { changes, range: EditorSelection.cursor(r.head + (unwrap ? -open.length : open.length)) };
        }
      }
      // Keep spaces at the ends of the selection outside the marks: "** bold **" isn't bold.
      if (!r.empty) {
        const text = state.sliceDoc(r.from, r.to);
        const lead = text.length - text.trimStart().length;
        const trail = text.length - text.trimEnd().length;
        if (lead + trail > 0 && lead < text.length) r = EditorSelection.range(r.from + lead, r.to - trail);
      }
      if (isWrapped(state, r.from, r.to, open, close)) {
        return {
          changes: [
            { from: r.from - open.length, to: r.from },
            { from: r.to, to: r.to + close.length },
          ],
          range: EditorSelection.range(r.from - open.length, r.to - open.length),
        };
      }
      return {
        changes: [
          { from: r.from, insert: open },
          { from: r.to, insert: close },
        ],
        range: EditorSelection.range(r.from + open.length, r.to + open.length),
      };
    });
    view.dispatch(tr, { scrollIntoView: true, userEvent: "input.format" });
    return true;
  };
}

/** The ==highlight== on one line that holds [from, to]: its span and color (null = default). */
function highlightAround(state: EditorState, from: number, to: number) {
  const line = state.doc.lineAt(from);
  if (state.doc.lineAt(to).number !== line.number) return null;
  const re = /==(?=\S)(.+?)==/g;
  for (let m = re.exec(line.text); m; m = re.exec(line.text)) {
    const start = line.from + m.index;
    const end = start + m[0].length;
    if (start <= from && to <= end) {
      const c = colorDot(m[1]);
      return { from: start, to: end, color: c?.key ?? null, dotLen: c?.dot.length ?? 0 };
    }
  }
  return null;
}

/** Color of the highlight at the cursor, "default" for a plain one, null when there's none. */
export function highlightAt(state: EditorState): HighlightColor | "default" | null {
  const r = state.selection.main;
  const h = highlightAround(state, r.from, r.to);
  return h ? (h.color ?? "default") : null;
}

/**
 * Highlights the selection (or the word under the cursor) in `color`, null = default.
 * Inside a highlight it changes the color; the same color again removes the highlight.
 */
export function setHighlight(color: HighlightColor | null): Command {
  const open = "==" + dotOf(color);
  return (view) => {
    const { state } = view;
    const tr = state.changeByRange((r) => {
      const h = highlightAround(state, r.from, r.to);
      if (h) {
        const set = state.changes(
          h.color === color
            ? [
                { from: h.from, to: h.from + 2 + h.dotLen },
                { from: h.to - 2, to: h.to },
              ]
            : { from: h.from + 2, to: h.from + 2 + h.dotLen, insert: dotOf(color) },
        );
        return { changes: set, range: r.map(set) };
      }
      if (state.doc.lineAt(r.from).number !== state.doc.lineAt(r.to).number) return wrapLines(state, r, open, "==");
      let { from, to } = r;
      if (r.empty) {
        const word = state.wordAt(r.head);
        if (word) ({ from, to } = word);
      } else {
        const text = state.sliceDoc(from, to);
        const lead = text.length - text.trimStart().length;
        const trail = text.length - text.trimEnd().length;
        if (lead < text.length) {
          from += lead;
          to -= trail;
        }
      }
      const set = state.changes([
        { from, insert: open },
        { from: to, insert: "==" },
      ]);
      const range = r.empty ? EditorSelection.cursor(r.head + open.length) : EditorSelection.range(from + open.length, to + open.length);
      return { changes: set, range };
    });
    view.dispatch(tr, { scrollIntoView: true, userEvent: "input.format" });
    return true;
  };
}

/** Line prefixes that stay outside inline marks: list, task, quote and heading markers. */
const LINE_PREFIX_RE = /^(?:[\t ]*(?:[-*+]|\d+[.)])[\t ]+(?:\[[ xX]\][\t ]+)?|[\t ]*(?:>[\t ]?)+|[\t ]*#{1,6}[\t ]+|[\t ]*)/;

/**
 * Wraps a selection that spans lines one line at a time, since inline marks can't cross
 * a blank line or a list marker. Unwraps instead when every selected line is wrapped.
 */
function wrapLines(state: EditorState, r: SelectionRange, open: string, close: string) {
  const parts: { from: number; to: number }[] = [];
  for (let n = state.doc.lineAt(r.from).number; n <= state.doc.lineAt(r.to).number; n++) {
    const line = state.doc.line(n);
    const from = Math.max(r.from, line.from + (line.text.match(LINE_PREFIX_RE)?.[0].length ?? 0));
    let to = Math.min(r.to, line.to);
    while (to > from && /\s/.test(state.sliceDoc(to - 1, to))) to--;
    if (to > from) parts.push({ from, to });
  }
  const wrapped = (p: { from: number; to: number }) =>
    p.to - p.from >= open.length + close.length &&
    state.sliceDoc(p.from, p.from + open.length) === open &&
    state.sliceDoc(p.to - close.length, p.to) === close;
  const unwrap = parts.length > 0 && parts.every(wrapped);
  const changes = parts.flatMap((p): ChangeSpec[] =>
    unwrap
      ? [
          { from: p.from, to: p.from + open.length },
          { from: p.to - close.length, to: p.to },
        ]
      : [
          { from: p.from, insert: open },
          { from: p.to, insert: close },
        ],
  );
  const set = state.changes(changes);
  return { changes: set, range: EditorSelection.range(set.mapPos(r.from, -1), set.mapPos(r.to, 1)) };
}

/**
 * Code on a selection that spans lines makes a fenced code block of those whole lines,
 * like Slack. If they already sit between ``` fences, the fences are removed instead.
 */
function fenceLines(state: EditorState, r: SelectionRange) {
  const { doc } = state;
  const first = doc.lineAt(r.from);
  // A selection ending at the very start of a line doesn't take that line.
  const last = r.to === doc.lineAt(r.to).from && r.to > r.from ? doc.line(doc.lineAt(r.to).number - 1) : doc.lineAt(r.to);
  const above = first.number > 1 ? doc.line(first.number - 1) : null;
  const below = last.number < doc.lines ? doc.line(last.number + 1) : null;
  const isFence = (t: string | undefined) => !!t && /^\s*```/.test(t);
  if (above && below && isFence(above.text) && below.text.trim() === "```") {
    const set = state.changes([
      { from: above.from, to: first.from },
      { from: last.to, to: below.to },
    ]);
    return { changes: set, range: EditorSelection.range(set.mapPos(first.from), set.mapPos(last.to)) };
  }
  const set = state.changes([
    { from: first.from, insert: "```\n" },
    { from: last.to, insert: "\n```" },
  ]);
  return { changes: set, range: EditorSelection.range(set.mapPos(first.from, 1), set.mapPos(last.to, -1)) };
}

/**
 * Line formats: quote and callout markers, then a heading, list or task marker.
 * "\t- [x] text" → "\ttext" (indentation stays), "> [!note] Title" → "Title", "## Heading" → "Heading".
 */
const LINE_FORMAT_RE =
  /^[\t ]*(?:(?:>[\t ]?)+(?:\[![^\]\n]*\][-+]?[\t ]*)?)?[\t ]*(?:#{1,6}[\t ]+|(?:[-*+]|\d+[.)])[\t ]+(?:\[[ xX]\][\t ]+)?)?/;
/** Lines that are formatting only and go away whole: code fences and horizontal rules. */
const FORMAT_ONLY_LINE_RE = /^[\t ]*(?:```|~~~|(?:-[\t ]*){3,}$|(?:\*[\t ]*){3,}$|(?:_[\t ]*){3,}$)/;

/** Inline marked spans as a whole, markers included: the ones clearInline strips. */
const INLINE_SPAN_RE =
  /!?\[[^\]\n]*\]\([^)\n]*\)|\[\[[^\]\n]+\]\]|(\*\*\*|\*\*|~~|==|%%)(?=\S).+?(?<=\S)\1|(?<!\w)__(?=\S).+?(?<=\S)__(?!\w)|`[^`\n]+`|\*(?=\S)[^*\n]+?(?<=\S)\*|(?<!\w)_(?=\S)[^_\n]+?(?<=\S)_(?!\w)/g;

/**
 * Strips inline formatting. Markers go only in matching pairs, so snake_case or 2*3 survive.
 * Repeats until nothing changes, so nested marks (~~**bold**, *italic*~~) clear in one go.
 */
function clearInline(text: string): string {
  for (let i = 0; i < 8; i++) {
    const next = clearInlineOnce(text);
    if (next === text) break;
    text = next;
  }
  return text;
}

function clearInlineOnce(text: string): string {
  return text
    .replace(/!?\[([^\]\n]*)\]\([^)\n]*\)/g, "$1") // [text](url), ![alt](src) → text
    .replace(/\[\[([^\]|\n]+)\|([^\]\n]+)\]\]/g, "$2") // [[note|alias]] → alias
    .replace(/\[\[([^\]\n]+)\]\]/g, "$1") // [[note]] → note
    .replace(/(\*\*\*|\*\*|~~|==|%%)(?=\S)(.+?)(?<=\S)\1/g, (_, mark: string, inner: string) =>
      mark === "==" ? inner.slice(colorDot(inner)?.dot.length ?? 0) : inner,
    )
    .replace(/(?<!\w)__(?=\S)(.+?)(?<=\S)__(?!\w)/g, "$1")
    .replace(/`([^`\n]+)`/g, "$1")
    .replace(/\*(?=\S)([^*\n]+?)(?<=\S)\*/g, "$1")
    .replace(/(?<!\w)_(?=\S)([^_\n]+?)(?<=\S)_(?!\w)/g, "$1")
    .replace(new RegExp(`[\\t ]*${SHOT_DONE_MARK}`, "g"), ""); // ✓ done marks
}

/**
 * Clear formatting: every line the selection touches becomes plain body
 * text. Headings, lists, tasks, quotes, callouts go (indentation stays), code fences and rules
 * are removed, and inline marks (bold, italic, strikethrough, highlight, code, comments,
 * links, ✓) are stripped inside the selection. With no selection it clears the cursor line.
 */
export const clearFormatting: Command = (view) => {
  const { state } = view;
  const tr = state.changeByRange((r) => {
    const { doc } = state;
    const first = doc.lineAt(r.from);
    // A selection ending at the very start of a line doesn't take that line.
    const last = r.to > r.from && r.to === doc.lineAt(r.to).from ? doc.line(doc.lineAt(r.to).number - 1) : doc.lineAt(r.to);
    const selFrom = r.empty ? first.from : r.from;
    const selTo = r.empty ? last.to : Math.min(r.to, last.to);
    const out: string[] = [];
    for (let n = first.number; n <= last.number; n++) {
      const line = doc.line(n);
      if (FORMAT_ONLY_LINE_RE.test(line.text)) continue;
      const prefix = line.text.match(LINE_FORMAT_RE)![0].length;
      const rest = line.text.slice(prefix);
      // Selection bounds within `rest`; inline marks outside the selection stay.
      let a = Math.max(0, Math.min(rest.length, selFrom - line.from - prefix));
      let b = Math.max(0, Math.min(rest.length, selTo - line.from - prefix));
      // A selection that touches a marked span takes the whole span, marks included: the
      // editor hides markers, so a mouse selection often starts or ends just inside them.
      for (let grown = true; grown; ) {
        grown = false;
        for (const m of rest.matchAll(INLINE_SPAN_RE)) {
          const s = m.index!, e = s + m[0].length;
          if (s < b && e > a && (s < a || e > b)) {
            a = Math.min(a, s);
            b = Math.max(b, e);
            grown = true;
          }
        }
      }
      out.push(line.text.match(/^[\t ]*/)![0] + rest.slice(0, a) + clearInline(rest.slice(a, b)) + rest.slice(b));
    }
    const insert = out.join("\n");
    return {
      changes: { from: first.from, to: last.to, insert },
      range: EditorSelection.range(first.from, first.from + insert.length),
    };
  });
  view.dispatch(tr, { userEvent: "input.format" });
  return true;
};

// ---------- Done (Ctrl+D) ----------

const TASK_BOX_RE = /^([\t ]*[-*+][\t ]+\[)([ xX])\]/;
const SHOT_LINE_RE = /^([\t ]*`\d{1,5}`)([\t ]*✓)?[\t ]*$/;

/** How a line is marked done: a task gets [x], a shot header ✓, any other line ~~ ~~. */
function doneState(text: string): "done" | "open" | "skip" {
  // Headings can be struck out too ("# ~~text~~"); they still don't count in "N of M done".
  if (!text.trim() || /^[\t ]*(?:```|~~~|\||>\s*\[!)/.test(text)) return "skip";
  const task = text.match(TASK_BOX_RE);
  if (task) return task[2] === " " ? "open" : "done";
  const shot = text.match(SHOT_LINE_RE);
  if (shot) return shot[2] ? "done" : "open";
  const prefix = text.match(LINE_PREFIX_RE)?.[0] ?? "";
  const rest = text.slice(prefix.length).trimEnd();
  if (!rest) return "skip";
  return rest.length > 4 && rest.startsWith("~~") && rest.endsWith("~~") ? "done" : "open";
}

function setDone(text: string, done: boolean): string {
  const task = text.match(TASK_BOX_RE);
  if (task) return task[1] + (done ? "x" : " ") + "]" + text.slice(task[0].length);
  const shot = text.match(SHOT_LINE_RE);
  if (shot) return done ? `${shot[1]} ${SHOT_DONE_MARK}` : shot[1];
  const prefix = text.match(LINE_PREFIX_RE)?.[0] ?? "";
  const rest = text.slice(prefix.length).trimEnd();
  return prefix + (done ? `~~${rest}~~` : rest.slice(2, -2));
}

/**
 * Ctrl+D: marks the cursor line (or every selected line) done, or open again if all of
 * them are done already. Tasks are checked, shot headers get ✓, other lines are struck out.
 */
export const toggleDone: Command = (view) => {
  const { state } = view;
  const lines = new Set<number>();
  for (const r of state.selection.ranges) {
    const last = r.to > r.from && r.to === state.doc.lineAt(r.to).from ? state.doc.lineAt(r.to).number - 1 : state.doc.lineAt(r.to).number;
    for (let n = state.doc.lineAt(r.from).number; n <= last; n++) lines.add(n);
  }
  const targets = [...lines].map((n) => state.doc.line(n)).filter((l) => doneState(l.text) !== "skip");
  if (!targets.length) return true;
  const done = !targets.every((l) => doneState(l.text) === "done");
  const changes = targets
    .map((l) => ({ from: l.from, to: l.to, insert: setDone(l.text, done) }))
    .filter((c, i) => c.insert !== targets[i].text);
  view.dispatch({ changes, scrollIntoView: true, userEvent: "input.format" });
  return true;
};

// ---------- Paragraph (line prefixes) ----------

export type ParagraphKind = "body" | "h1" | "h2" | "h3" | "h4" | "h5" | "h6" | "bullet" | "numbered" | "task" | "quote";

/** Strips any heading, list, task or quote prefix, keeping indentation. */
const LINE_PREFIX = /^(\s*)(?:#{1,6}\s+|>\s?|[-*+]\s+\[[ xX]\]\s+|[-*+]\s+|\d+[.)]\s+)?/;

export function setParagraph(kind: ParagraphKind): Command {
  return (view) => {
    const { state } = view;
    const lines = new Set<number>();
    for (const r of state.selection.ranges) {
      const a = state.doc.lineAt(r.from).number;
      const b = state.doc.lineAt(r.to).number;
      for (let n = a; n <= b; n++) lines.add(n);
    }
    let i = 0;
    const changes = [...lines].sort((a, b) => a - b).map((n) => {
      const line = state.doc.line(n);
      const m = line.text.match(LINE_PREFIX)!;
      const indent = m[1];
      let prefix = "";
      if (kind.startsWith("h")) prefix = "#".repeat(Number(kind[1])) + " ";
      else if (kind === "bullet") prefix = "- ";
      else if (kind === "numbered") prefix = `${++i}. `;
      else if (kind === "task") prefix = "- [ ] ";
      else if (kind === "quote") prefix = "> ";
      return { from: line.from, to: line.from + m[0].length, insert: indent + prefix };
    });
    // Map cursors forward (assoc 1) so one at the line start lands after the new
    // prefix, e.g. right after the checkbox of a new task.
    const set = state.changes(changes);
    const selection = EditorSelection.create(
      state.selection.ranges.map((r) => EditorSelection.range(set.mapPos(r.anchor, 1), set.mapPos(r.head, 1))),
      state.selection.mainIndex,
    );
    view.dispatch({ changes: set, selection, userEvent: "input.format" });
    return true;
  };
}

// ---------- Insert blocks ----------

// The format hotkeys in a table cell format it just like text in the note.
setCellKeyCommands({ bold: wrapWith("**"), italic: wrapWith("*"), code: wrapWith("`") });

export type BlockKind = "callout" | "code" | "rule" | "table";

const BLOCKS: Record<BlockKind, { text: string; cursor: number }> = {
  callout: { text: "> [!note]\n> ", cursor: 12 },
  code: { text: "```\n\n```\n", cursor: 4 },
  rule: { text: "---\n", cursor: 4 },
  // The cursor lands on the line under the table, so the table renders and a cell takes focus.
  table: { text: NEW_TABLE + "\n", cursor: NEW_TABLE.length + 1 },
};

/**
 * Inserts `text` as its own block at the cursor line, with a blank line before it
 * when needed (--- right under text would turn that paragraph into a heading).
 */
function insertAsBlock(view: EditorView, text: string, cursor: number) {
  const { state } = view;
  const line = state.doc.lineAt(state.selection.main.head);
  const onEmpty = line.text.trim() === "";
  const from = onEmpty ? line.from : line.to;
  const prevText = onEmpty ? (line.number > 1 ? state.doc.line(line.number - 1).text : "") : line.text;
  const lead = (onEmpty ? "" : "\n") + (prevText.trim() ? "\n" : "");
  view.dispatch({
    changes: { from, to: line.to, insert: lead + text },
    selection: EditorSelection.cursor(from + lead.length + cursor),
    scrollIntoView: true,
    userEvent: "input.insert",
  });
  view.focus();
}

/** Inserts a block on its own line(s) at the cursor. */
export function insertBlock(kind: BlockKind): Command {
  return (view) => {
    // Selected text goes inside a new code block, with its language guessed.
    if (kind === "code" && wrapInCodeBlock(view)) return true;
    insertAsBlock(view, BLOCKS[kind].text, BLOCKS[kind].cursor);
    return true;
  };
}

/**
 * Puts a ✓ done mark at the cursor (replacing any selection), with a space before it
 * when it would otherwise touch the previous word.
 */
export const insertDoneMark: Command = (view) => {
  const tr = view.state.changeByRange((r) => {
    const before = view.state.sliceDoc(r.from - 1, r.from);
    const insert = (before && !/\s/.test(before) ? " " : "") + SHOT_DONE_MARK;
    return { changes: { from: r.from, to: r.to, insert }, range: EditorSelection.cursor(r.from + insert.length) };
  });
  view.dispatch(tr, { scrollIntoView: true, userEvent: "input" });
  return true;
};

export interface ShotRange {
  from: number;
  to: number;
  step: number;
  /** Zero-padded width, e.g. 3 for `010`. */
  width: number;
}

/** Shot numbers in a range, e.g. 10..50 step 10 → ["010", "020", …, "050"]. Capped at 500. */
export function shotNumbers(r: ShotRange): string[] {
  const out: string[] = [];
  for (let n = r.from; n <= r.to && out.length < 500; n += r.step) out.push(String(n).padStart(r.width, "0"));
  return out;
}

/** Inserts a shot header per number, each followed by an empty line to write in. */
export function insertShots(r: ShotRange): Command {
  return (view) => {
    const nums = shotNumbers(r);
    if (!nums.length) return false;
    const text = nums.map((s) => "`" + s + "`\n").join("\n\n");
    // Cursor on the empty line right under the first header.
    insertAsBlock(view, text + "\n", nums[0].length + 3);
    return true;
  };
}

// ---------- Look ----------

const highlight = HighlightStyle.define([
  { tag: t.heading1, fontWeight: "600", fontSize: "1.35em" },
  { tag: t.heading2, fontWeight: "600", fontSize: "1.2em" },
  { tag: [t.heading3, t.heading4, t.heading5, t.heading6], fontWeight: "600" },
  { tag: t.strong, fontWeight: "600" },
  { tag: t.emphasis, fontStyle: "italic" },
  { tag: t.strikethrough, textDecoration: "line-through", color: "var(--text-3)" },
  {
    tag: t.monospace,
    fontFamily: "var(--font-mono)",
    fontVariantLigatures: "none",
    fontSize: "0.9em",
    fontWeight: "600",
    backgroundColor: "var(--chip)",
    borderRadius: "4px",
    padding: "1px 4px",
  },
  { tag: [t.link, t.url], color: "var(--focus)" },
  { tag: t.quote, color: "var(--text-2)" },
  // Markup characters: ` ~~ ** # - etc. Visible but quiet.
  { tag: [t.processingInstruction, t.meta, t.contentSeparator], color: "var(--text-3)" },

  // Code in fenced blocks.
  {
    tag: [t.keyword, t.controlKeyword, t.operatorKeyword, t.definitionKeyword, t.moduleKeyword, t.modifier, t.self],
    color: "var(--code-keyword)",
  },
  { tag: [t.string, t.special(t.string), t.regexp, t.character], color: "var(--code-string)" },
  { tag: [t.number, t.bool, t.null, t.atom, t.unit], color: "var(--code-number)" },
  { tag: [t.comment, t.lineComment, t.blockComment, t.docComment], color: "var(--text-3)", fontStyle: "italic" },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.macroName], color: "var(--code-function)" },
  { tag: [t.typeName, t.className, t.namespace, t.tagName], color: "var(--code-type)" },
  { tag: [t.propertyName, t.attributeName], color: "var(--code-property)" },
  { tag: t.invalid, color: "var(--danger)" },
]);

const look = EditorView.theme({
  "&": {
    height: "100%",
    backgroundColor: "var(--bg-editor)",
    color: "var(--text-1)",
    fontSize: "var(--fs-text)",
  },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": {
    fontFamily: "var(--font-text)",
    lineHeight: "var(--lh-text)",
    padding: "var(--gap-2) 0 30vh",
  },
  ".cm-content": {
    maxWidth: "760px",
    margin: "0 auto",
    padding: "0 var(--gap-6)",
    caretColor: "var(--text-1)",
    userSelect: "text",
    // One tab = one list level = a checkbox or bullet plus its gap (16 + 8 px), so nested
    // text lines up under its parent's text. Overrides CodeMirror's inline tab-size.
    tabSize: `${INDENT_PX}px !important`,
  },
  ".cm-line": { padding: "0" },
  ".cm-cursor": { borderLeftColor: "var(--text-1)", borderLeftWidth: "1.5px" },
  "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection": {
    backgroundColor: "var(--selection) !important",
  },
  ".cm-selectionMatch": { backgroundColor: "var(--hover)" },
  ".cm-placeholder": { color: "var(--text-3)" },
  ".cm-hl": { backgroundColor: "var(--highlight)", borderRadius: "3px" },
  ".cm-hl-red": { backgroundColor: "var(--hl-red)" },
  ".cm-hl-orange": { backgroundColor: "var(--hl-orange)" },
  ".cm-hl-yellow": { backgroundColor: "var(--hl-yellow)" },
  ".cm-hl-green": { backgroundColor: "var(--hl-green)" },
  ".cm-hl-blue": { backgroundColor: "var(--hl-blue)" },
  ".cm-hl-purple": { backgroundColor: "var(--hl-purple)" },
  ".cm-comment": { color: "var(--text-3)" },
  ".cm-bullet": {
    display: "inline-block",
    // Not the hanging indent its line has.
    textIndent: "0",
    width: "16px",
    marginRight: "8px",
    textAlign: "center",
    color: "var(--text-3)",
  },
  ".cm-number-mark": { display: "inline-block", minWidth: `${INDENT_PX}px`, textIndent: "0" },
  ".cm-line.cm-quote-line": { borderLeft: "3px solid var(--border-strong)", paddingLeft: "var(--gap-3)" },

  // Images: shown at their own size, never wider than the text column.
  ".cm-image": {
    position: "relative",
    display: "inline-block",
    maxWidth: "100%",
    verticalAlign: "top",
    margin: "4px 0",
    lineHeight: "0",
  },
  ".cm-image img": {
    display: "block",
    maxWidth: "100%",
    height: "auto",
    borderRadius: "var(--radius-sm)",
    border: "1px solid var(--border)",
    cursor: "grab",
  },
  ".cm-image-handle": {
    position: "absolute",
    right: "-8px",
    bottom: "-8px",
    width: "18px",
    height: "18px",
    boxSizing: "border-box",
    borderRadius: "50%",
    background: "var(--bg-editor)",
    border: "2px solid var(--text-2)",
    cursor: "nwse-resize",
    opacity: "0",
    transition: "opacity 120ms, background-color 120ms, border-color 120ms, transform 120ms",
    touchAction: "none",
  },
  ".cm-image-handle:hover": { borderColor: "var(--accent)" },
  // While dragging: filled with the accent and a little larger, so it's clear it's held.
  ".cm-image-handle.cm-image-handle-active": {
    opacity: "1",
    background: "var(--accent)",
    borderColor: "var(--accent)",
    transform: "scale(1.15)",
  },
  // A selected image takes the place of the text cursor, which would blink beside it.
  "&.cm-image-picked .cm-cursorLayer": { display: "none" },
  ".cm-image:hover .cm-image-handle, .cm-image-handle:active, .cm-image-selected .cm-image-handle": { opacity: "1" },
  ".cm-image-selected img": { outline: "2px solid var(--accent)", outlineOffset: "2px" },
  // Touch screens have no hover: keep the image handle and the table's + bars visible there.
  "@media (hover: none)": { ".cm-image-handle, .cm-table-add-row, .cm-table-add-col": { opacity: "1" } },
  ".cm-image-missing": {
    lineHeight: "var(--lh-text)",
    padding: "2px 8px",
    borderRadius: "var(--radius-sm)",
    border: "1px dashed var(--border-strong)",
    color: "var(--text-3)",
  },

  // YouTube cards: a fixed 320×180 thumbnail with the title under it; a chip when offline.
  ".cm-video": {
    display: "inline-flex",
    flexDirection: "column",
    width: "320px",
    maxWidth: "100%",
    verticalAlign: "top",
    margin: "4px 0",
    borderRadius: "var(--radius-sm)",
    border: "1px solid var(--border)",
    overflow: "hidden",
    cursor: "pointer",
    lineHeight: "var(--lh-text)",
    transition: "border-color 120ms",
  },
  ".cm-video:hover": { borderColor: "var(--border-strong)" },
  ".cm-video-thumb": { position: "relative", display: "block", aspectRatio: "16 / 9", background: "var(--bg-side)" },
  ".cm-video-thumb img": { display: "block", width: "100%", height: "100%", objectFit: "cover" },
  ".cm-video-play": {
    position: "absolute",
    left: "50%",
    top: "50%",
    width: "48px",
    height: "34px",
    transform: "translate(-50%, -50%)",
    borderRadius: "10px",
    background: "rgba(0, 0, 0, 0.6)",
    color: "#fff",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    transition: "background-color 120ms",
  },
  ".cm-video-play svg": { width: "24px", height: "24px" },
  ".cm-video:hover .cm-video-play": { background: "#e62117" },
  ".cm-video-title": {
    padding: "4px 8px",
    whiteSpace: "nowrap",
    overflow: "hidden",
    textOverflow: "ellipsis",
    color: "var(--text-1)",
  },
  ".cm-video-offline": { flexDirection: "row", alignItems: "center", width: "auto", margin: "0" },
  ".cm-video-offline .cm-video-thumb": { aspectRatio: "auto", background: "none" },
  ".cm-video-offline img": { display: "none" },
  ".cm-video-offline .cm-video-play": {
    position: "static",
    transform: "none",
    width: "22px",
    height: "16px",
    marginLeft: "6px",
    borderRadius: "4px",
    background: "#e62117",
  },
  ".cm-video-offline .cm-video-play svg": { width: "14px", height: "14px" },

  // Link chips: the site's icon and the link text, in a soft pill that sits in the line.
  ".cm-link": {
    display: "inline-flex",
    alignItems: "center",
    gap: "5px",
    maxWidth: "100%",
    padding: "0 7px",
    margin: "0 1px",
    borderRadius: "6px",
    border: "1px solid var(--border)",
    background: "var(--bg-side)",
    color: "var(--text-1)",
    cursor: "pointer",
    verticalAlign: "baseline",
    lineHeight: "1.5",
    transition: "border-color 120ms",
  },
  ".cm-link:hover": { borderColor: "var(--border-strong)" },
  ".cm-link-icon": { display: "inline-flex", flex: "none", width: "14px", height: "14px", color: "var(--text-2)" },
  ".cm-link-icon img, .cm-link-icon svg": { width: "14px", height: "14px", borderRadius: "2px" },
  ".cm-link-text": { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },

  // Task lists
  ".cm-task-box": {
    appearance: "none",
    width: "16px",
    height: "16px",
    margin: "0 8px 0 0",
    verticalAlign: "-3px",
    border: "1.5px solid var(--text-3)",
    borderRadius: "4px",
    cursor: "pointer",
  },
  ".cm-task-box:hover": { borderColor: "var(--text-2)" },
  ".cm-task-box:checked": {
    backgroundColor: "var(--accent)",
    borderColor: "var(--accent)",
    backgroundImage:
      "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='white' stroke-width='3.5' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M20 6 9 17l-5-5'/%3E%3C/svg%3E\")",
    backgroundSize: "12px",
    backgroundPosition: "center",
    backgroundRepeat: "no-repeat",
  },
  ".cm-task-done": { textDecoration: "line-through", color: "var(--text-3)" },
  ".cm-shot-done": { color: "var(--done)", fontWeight: "700", paddingLeft: "2px" },


  // Code blocks
  ".cm-line.cm-codeblock": {
    backgroundColor: "var(--bg-codeblock)",
    fontFamily: "var(--font-mono)",
    fontVariantLigatures: "none",
    fontSize: "0.9em",
    padding: "0 var(--gap-4)",
  },
  ".cm-line.cm-codeblock-first": { borderRadius: "6px 6px 0 0", paddingTop: "var(--gap-1)", position: "relative" },
  ".cm-line.cm-codeblock-last": { borderRadius: "0 0 6px 6px", paddingBottom: "var(--gap-1)" },
  ".cm-line.cm-codeblock-first.cm-codeblock-last": { borderRadius: "6px" },
  ".cm-codeblock span": { backgroundColor: "transparent", fontWeight: "normal", padding: "0" },
  // The language label sits in the block's top-right corner, on the opening fence's line,
  // without making that line any taller.
  ".cm-code-lang-row": { position: "absolute", top: "4px", right: "8px", lineHeight: "1" },
  ".cm-code-lang": {
    font: "inherit",
    fontFamily: "var(--font-text)",
    fontSize: "11px",
    padding: "2px 7px",
    borderRadius: "5px",
    border: "1px solid transparent",
    background: "transparent",
    color: "var(--text-3)",
    cursor: "pointer",
    transition: "color 120ms, border-color 120ms",
  },
  ".cm-code-lang:hover": { color: "var(--text-1)", borderColor: "var(--border-strong)" },

  // Tables: cells edited in place. The + bars at the right and bottom show on hover.
  ".cm-table-wrap": {
    position: "relative",
    // As wide as the table, so the + bars sit right at its edges.
    width: "fit-content",
    maxWidth: "100%",
    boxSizing: "border-box",
    margin: "6px 0",
    paddingRight: "22px",
    paddingBottom: "22px",
  },
  ".cm-table-scroll": { overflowX: "auto", maxWidth: "100%" },
  ".cm-table": {
    borderCollapse: "separate",
    borderSpacing: "0",
    border: "1px solid var(--border-strong)",
    borderRadius: "6px",
  },
  ".cm-table th, .cm-table td": {
    minWidth: "72px",
    maxWidth: "360px",
    // A row of empty cells keeps a full line's height (height is a minimum in tables).
    height: "calc(1em * var(--lh-text) + 10px)",
    boxSizing: "border-box",
    padding: "5px 12px",
    textAlign: "left",
    verticalAlign: "top",
    borderRight: "1px solid var(--border)",
    borderBottom: "1px solid var(--border)",
    outline: "none",
    whiteSpace: "pre-wrap",
    // Whole words stay whole: a narrow window scrolls the table sideways instead. (In a table
    // cell even break-word lets the browser split words to shrink the column.)
    overflowWrap: "normal",
    wordBreak: "normal",
    caretColor: "var(--text-1)",
    cursor: "text",
  },
  ".cm-table tr > :last-child": { borderRight: "none" },
  ".cm-table tbody tr:last-child > *": { borderBottom: "none" },
  ".cm-table th": { fontWeight: "600", backgroundColor: "var(--chip)" },
  ".cm-table thead tr > :first-child": { borderTopLeftRadius: "5px" },
  ".cm-table thead tr > :last-child": { borderTopRightRadius: "5px" },
  ".cm-table th:focus, .cm-table td:focus": { boxShadow: "inset 0 0 0 2px var(--accent)", borderRadius: "2px" },
  // A block of selected cells: tinted, and no text selection or caret inside it.
  ".cm-table .cm-cell-selected": { backgroundColor: "var(--selection)" },
  ".cm-table-block .cm-table": { userSelect: "none" },
  ".cm-table-block .cm-table th, .cm-table-block .cm-table td": { caretColor: "transparent" },
  ".cm-table-code": {
    fontFamily: "var(--font-mono)",
    fontVariantLigatures: "none",
    fontSize: "0.9em",
    padding: "1px 4px",
    borderRadius: "4px",
    backgroundColor: "var(--chip)",
  },
  ".cm-table-link": { color: "var(--code-function)", textDecoration: "underline", textUnderlineOffset: "2px" },
  ".cm-table-add-row, .cm-table-add-col": {
    position: "absolute",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    padding: "0",
    font: "inherit",
    fontSize: "14px",
    lineHeight: "1",
    color: "var(--text-3)",
    background: "transparent",
    border: "1px dashed transparent",
    borderRadius: "5px",
    cursor: "pointer",
    opacity: "0",
    transition: "opacity 120ms, color 120ms, border-color 120ms, background-color 120ms",
  },
  ".cm-table-add-row": { left: "0", right: "22px", bottom: "2px", height: "16px" },
  ".cm-table-add-col": { top: "0", bottom: "22px", right: "2px", width: "16px" },
  ".cm-table-wrap:hover .cm-table-add-row, .cm-table-wrap:hover .cm-table-add-col, .cm-table-editing .cm-table-add-row, .cm-table-editing .cm-table-add-col": {
    opacity: "1",
    borderColor: "var(--border-strong)",
  },
  ".cm-table-add-row:hover, .cm-table-add-col:hover": { color: "var(--text-1)", backgroundColor: "var(--hover)" },

  // Horizontal rule
  ".cm-line.cm-hr": { position: "relative" },
  ".cm-line.cm-hr::after": {
    content: '""',
    position: "absolute",
    left: "0",
    right: "0",
    top: "50%",
    borderTop: "1px solid var(--border-strong)",
  },

  // Callouts. --cc is the type's color as an "r, g, b" triplet.
  ".cm-line.cm-callout": {
    backgroundColor: "rgba(var(--cc), 0.1)",
    padding: "0 var(--gap-4)",
  },
  ".cm-line.cm-callout-first": {
    borderRadius: "6px 6px 0 0",
    paddingTop: "var(--gap-2)",
    color: "rgb(var(--cc))",
    fontWeight: "600",
  },
  ".cm-line.cm-callout-last": { borderRadius: "0 0 6px 6px", paddingBottom: "var(--gap-2)" },
  ".cm-line.cm-callout-first.cm-callout-last": { borderRadius: "6px" },
  ...Object.fromEntries(Object.entries(CALLOUT_COLORS).map(([name, rgb]) => [`.cm-callout-${name}`, { "--cc": rgb }])),
  ".cm-callout-title": { display: "inline-flex", alignItems: "center", gap: "var(--gap-2)" },
  // The icon opens the type menu: a quiet button that shows itself on hover.
  ".cm-callout-type": {
    display: "inline-flex",
    padding: "2px",
    margin: "-2px",
    border: "none",
    borderRadius: "4px",
    background: "none",
    color: "inherit",
    cursor: "pointer",
  },
  ".cm-callout-type:hover": { backgroundColor: "rgba(var(--cc), 0.2)" },
  ".cm-callout-title-text": { paddingLeft: "var(--gap-2)" },
  ".cm-callout-icon": { width: "16px", height: "16px", flex: "none" },
  // Autocomplete list (callout types), drawn like the app's context menus.
  ".cm-tooltip.cm-tooltip-autocomplete": {
    padding: "var(--gap-1)",
    background: "var(--bg-popover)",
    border: "1px solid var(--border-strong)",
    borderRadius: "var(--radius)",
    boxShadow: "var(--shadow-pop)",
  },
  ".cm-tooltip.cm-tooltip-autocomplete > ul": { fontFamily: "var(--font-ui)", maxHeight: "300px", minWidth: "200px" },
  ".cm-tooltip.cm-tooltip-autocomplete > ul > li": {
    display: "flex",
    alignItems: "center",
    gap: "var(--gap-2)",
    height: "30px",
    padding: "0 var(--gap-2)",
    borderRadius: "var(--radius-sm)",
    color: "var(--text-1)",
  },
  ".cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]": { background: "var(--hover)", color: "var(--text-1)" },
  ".cm-completion-callout-icon": { display: "inline-flex" },
  ".cm-completionDetail": { marginLeft: "auto", paddingLeft: "var(--gap-4)", fontStyle: "normal", color: "var(--text-3)" },
  ".cm-panels": { backgroundColor: "var(--bg-editor)", color: "var(--text-1)" },
  ".cm-panels.cm-panels-top": { borderBottom: "1px solid var(--border)" },
  ".cm-panels.cm-panels-bottom": { borderTop: "1px solid var(--border)" },
  ".cm-searchMatch": { backgroundColor: "var(--highlight)", borderRadius: "2px" },
  ".cm-searchMatch.cm-searchMatch-selected": {
    backgroundColor: "rgba(242, 160, 40, 0.75)",
    color: "#141413",
  },
});

/** Leading whitespace and list marker ("- ", "1. ", "- [ ] ") of a list item line. */
const LIST_ITEM_RE = /^([\t ]*)(?:[-*+]|\d+[.)])[\t ]+(?:\[[ xX]\][\t ]+)?/;

/**
 * Shift+Enter in a list: a new line inside the same item, without a new marker,
 * indented one level so its text lines up under the item's text.
 * On a line that is already such a continuation, keeps its indent.
 */
const softBreakInList: Command = (view) => {
  const { state } = view;
  const range = state.selection.main;
  const line = state.doc.lineAt(range.head);
  let indent: string | null = null;
  const item = line.text.match(LIST_ITEM_RE);
  if (item) {
    indent = item[1] + "\t";
  } else {
    const ws = line.text.match(/^[\t ]*/)![0];
    // A continuation line: indented, and inside a list item according to the parser.
    for (let n: ReturnType<typeof syntaxTree>["topNode"] | null = syntaxTree(state).resolveInner(line.from, 1); n; n = n.parent) {
      if (n.name === "ListItem") {
        indent = ws;
        break;
      }
    }
  }
  if (indent === null) return false;
  const insert = "\n" + indent;
  view.dispatch({
    changes: { from: range.from, to: range.to, insert },
    selection: EditorSelection.cursor(range.from + insert.length),
    scrollIntoView: true,
    userEvent: "input",
  });
  return true;
};

/** The innermost list item containing `pos`, if any. */
function listItemAt(state: EditorState, pos: number) {
  for (let n: ReturnType<typeof syntaxTree>["topNode"] | null = syntaxTree(state).resolveInner(pos, 1); n; n = n.parent) {
    if (n.name === "ListItem") return n;
  }
  return null;
}

/**
 * Enter on a continuation line (one added with Shift+Enter): starts the next item of the
 * list that line belongs to, with the same kind of marker. A task gets a
 * fresh "[ ]", a numbered item the next number. Marker lines are left to the Markdown keymap.
 */
const newItemFromContinuation: Command = (view) => {
  const { state } = view;
  const range = state.selection.main;
  const line = state.doc.lineAt(range.head);
  if (LIST_ITEM_RE.test(line.text)) return false;
  const item = listItemAt(state, line.from + line.text.match(/^[\t ]*/)![0].length);
  if (!item) return false;
  const itemLine = state.doc.lineAt(item.from);
  if (itemLine.number === line.number) return false;
  const m = itemLine.text.match(/^([\t ]*)([-*+]|(\d+)([.)]))([\t ]+)(\[[ xX]\][\t ]+)?/);
  if (!m) return false;
  const bullet = m[3] ? `${Number(m[3]) + 1}${m[4]}` : m[2];
  const marker = m[1] + bullet + " " + (m[6] ? "[ ] " : "");
  // An empty continuation line becomes the new item; otherwise split at the cursor.
  const blank = line.text.trim() === "" && range.empty;
  const from = blank ? line.from : range.from;
  const to = blank ? line.to : range.to;
  const insert = (blank ? "" : "\n") + marker;
  view.dispatch({
    changes: { from, to, insert },
    selection: EditorSelection.cursor(from + insert.length),
    scrollIntoView: true,
    userEvent: "input",
  });
  return true;
};

/** Paired inline marks (outermost match first): ***, **, ~~, ==, %%. */
const INLINE_PAIR_RE = /(\*\*\*|\*\*|~~|==|%%)(?=\S)(.+?)(?<=\S)\1/g;

/** Inline mark pairs around offset `pos` of `text`, outermost first (offsets within `text`). */
function pairsAround(text: string, pos: number, base = 0): { from: number; to: number; mark: string }[] {
  for (const m of text.matchAll(INLINE_PAIR_RE)) {
    const from = base + m.index!;
    const to = from + m[0].length;
    if (pos <= from || pos >= to) continue;
    const mark = m[1];
    return [{ from, to, mark }, ...pairsAround(m[2], pos, from + mark.length)];
  }
  return [];
}

/**
 * Enter / Shift+Enter inside inline marks (~~done~~, **bold**…): the marks are hidden, so a
 * cursor at the end of the visible text is really before the closing marks, and a plain split
 * would carry them to the new line. At the edge of the text the cursor steps outside the marks;
 * in the middle the marks are closed before the break and reopened after it.
 */
function outsideMarks(newline: Command): Command {
  return (view) => {
    const { state } = view;
    const range = state.selection.main;
    if (!range.empty || state.selection.ranges.length > 1 || inInlineCode(state, range.head)) return false;
    const line = state.doc.lineAt(range.head);
    const pairs = pairsAround(line.text, range.head - line.from);
    if (!pairs.length) return false;
    let cur = range.head - line.from;
    const split: string[] = [];
    for (const p of pairs.reverse()) {
      if (cur === p.to - p.mark.length) cur = p.to;
      else if (cur === p.from + p.mark.length) cur = p.from;
      else if (cur > p.from + p.mark.length && cur < p.to - p.mark.length) split.push(p.mark);
    }
    if (cur === range.head - line.from && !split.length) return false;
    let from = line.from + cur;
    let to = from;
    let insert = "";
    if (split.length) {
      // A closing mark can't follow a space, nor an opening one precede it.
      while (from > line.from && /[\t ]/.test(state.doc.sliceString(from - 1, from))) from--;
      while (to < line.to && /[\t ]/.test(state.doc.sliceString(to, to + 1))) to++;
      insert = split.join("") + [...split].reverse().join("");
    }
    const anchor = from + split.join("").length;
    view.dispatch({ changes: { from, to, insert }, selection: EditorSelection.cursor(anchor), userEvent: "input" });
    return newline(view);
  };
}

const newlineOutsideMarks = outsideMarks(
  (view) => newItemFromContinuation(view) || insertNewlineContinueMarkup(view) || insertNewlineAndIndent(view),
);
const softBreakOutsideMarks = outsideMarks((view) => softBreakInList(view) || insertNewlineAndIndent(view));

/** Runs the one of `commands` whose hotkey was pressed. */
function runHotkey(commands: Partial<Record<CommandId, (view: EditorView) => boolean>>) {
  return (view: EditorView, e: KeyboardEvent) => {
    const id = hotkeys.command(comboOf(e), isCode(view.state));
    return (id && commands[id]?.(view)) || false;
  };
}

const noteKeys = Prec.highest(
  keymap.of([
    { key: "Enter", run: newlineOutsideMarks },
    { key: "Enter", run: newItemFromContinuation },
    { key: "Shift-Enter", run: softBreakOutsideMarks },
    { key: "Shift-Enter", run: softBreakInList },
    // Before CodeMirror's own keys, so a hotkey wins over what it has on the same combination.
    { any: runHotkey({ bold: wrapWith("**"), italic: wrapWith("*"), code: wrapWith("`"), done: toggleDone }) },
  ]),
);

/** In code the formatting hotkeys do nothing, rather than what the browser has on them. */
const nothing = () => true;
/** Format JSON or Minify JSON; a message when the text isn't valid JSON. */
const jsonCommand = (minify: boolean) => (view: EditorView) => {
  const problem = formatJson(view, minify);
  if (problem) view.state.facet(hooksFacet)?.onError?.(problem);
  return true;
};
// Notes' formatting keys do nothing in code; the "done" key (Ctrl+D) selects the next match, as in code editors.
const codeKeys = Prec.highest(
  keymap.of([
    {
      any: runHotkey({
        bold: nothing,
        italic: nothing,
        code: nothing,
        done: selectNextOccurrence,
        formatJson: jsonCommand(false),
        minifyJson: jsonCommand(true),
        upperCase: changeCase("upper"),
        lowerCase: changeCase("lower"),
        titleCase: changeCase("title"),
        joinLines,
        sortLines: sortLinesAsc,
        sortLinesDesc,
        removeDuplicateLines,
        removeEmptyLines,
        toggleBookmark,
        nextBookmark,
        prevBookmark,
      }),
    },
  ]),
);

const findKeys = Prec.highest(
  keymap.of([{ any: runHotkey({ find: openFind, replace: openReplace }), scope: "editor search-panel" }]),
);

// ---------- Find / replace ----------

type FindPanelApi = { update(u: ViewUpdate): void; setReplaceMode(on: boolean, focus?: boolean): void; focus(): void };
const findPanels = new WeakMap<EditorView, FindPanelApi>();
/** Whether the next panel opens with the replace row (set by openReplace). */
let nextReplaceMode = false;

const findPanel = search({
  top: true,
  createPanel(view) {
    const dom = document.createElement("div");
    const api = mount(FindPanel, { target: dom, props: { view, replaceMode: nextReplaceMode } }) as FindPanelApi;
    nextReplaceMode = false;
    findPanels.set(view, api);
    return {
      dom,
      top: true,
      update: (u) => api.update(u),
      destroy: () => {
        findPanels.delete(view);
        void unmount(api);
      },
    };
  },
});

function openFindPanel(view: EditorView, replace: boolean): boolean {
  const open = searchPanelOpen(view.state);
  if (!open) nextReplaceMode = replace;
  openSearchPanel(view); // picks up the selected text as the query
  const panel = findPanels.get(view);
  if (open) panel?.setReplaceMode(replace);
  // After the click that opened it (from a menu) has settled.
  requestAnimationFrame(() => panel?.focus());
  return true;
}

/** Find in note. */
export function openFind(view: EditorView): boolean {
  return openFindPanel(view, false);
}
/** Find and replace in note. */
export function openReplace(view: EditorView): boolean {
  return openFindPanel(view, true);
}

// ---------- Images ----------

/**
 * The change that puts image links on their own line(s) after the line at `pos` (or in place
 * of an empty line), so a screenshot lands right under the comment it belongs to.
 */
export function imageLinksSpec(state: EditorState, names: string[], pos = state.selection.main.head) {
  const line = state.doc.lineAt(Math.min(Math.max(pos, 0), state.doc.length));
  const text = names.map(imageMarkdown).join("\n");
  const empty = line.text.trim() === "";
  const from = empty ? line.from : line.to;
  const insert = (empty ? "" : "\n") + text;
  return {
    changes: { from, to: line.to, insert },
    selection: EditorSelection.cursor(from + insert.length),
    scrollIntoView: true,
    userEvent: "input.paste",
  };
}

/** Links images in the view's note, at `pos` (default: after the cursor's line). */
export function insertImageLinks(view: EditorView, names: string[], pos = view.state.selection.main.head) {
  if (names.length) view.dispatch(imageLinksSpec(view.state, names, pos));
}

/** The hooks of the note a state belongs to; they tell one note's states from another's. */
const hooksFacet = Facet.define<EditorHooks, EditorHooks | null>({ combine: (v) => v[0] ?? null });

/**
 * Stores images with `save` and links them, if the note can have images. The view is shared between tabs, so if it shows
 * another note by then, the links go to the note the image was pasted into, not the visible one.
 */
export async function linkImagesWhenSaved(
  view: EditorView,
  save: () => Promise<string[] | string | null>,
  pos = view.state.selection.main.head,
) {
  const hooks = view.state.facet(hooksFacet);
  try {
    if (hooks?.beforeImages && !(await hooks.beforeImages())) return;
    const got = await save();
    const names = got === null ? [] : Array.isArray(got) ? got : [got];
    if (!names.length) return;
    if (view.dom.isConnected && view.state.facet(hooksFacet) === hooks) {
      insertImageLinks(view, names, pos);
      view.focus();
    } else {
      hooks?.onLateImages?.(names, pos);
    }
  } catch (e) {
    (hooks?.onError ?? console.error)(e);
  }
}

/** Saves the image files and links them at `pos`; returns false when none are images. */
function takeImages(view: EditorView, files: File[], pos: number): boolean {
  const images = files.filter(isStorableImage);
  if (!images.length) return false;
  void linkImagesWhenSaved(view, () => Promise.all(images.map(saveImage)), pos);
  return true;
}

/**
 * A click in the empty space below the note starts a new line there. When
 * the last line is already empty, the cursor just goes to it.
 */
const clickBelowEnd = ViewPlugin.define((view) => {
  const onDown = (e: MouseEvent) => {
    if (e.button !== 0 || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return;
    // Only the scroller's own empty area, not text, widgets or the find panel.
    if (e.target !== view.scrollDOM && e.target !== view.contentDOM) return;
    const { doc } = view.state;
    const bottom = view.documentTop + view.lineBlockAt(doc.length).bottom;
    if (e.clientY <= bottom) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    const last = doc.line(doc.lines);
    if (last.text.trim()) {
      view.dispatch({
        changes: { from: doc.length, insert: "\n" },
        selection: { anchor: doc.length + 1 },
        scrollIntoView: true,
        userEvent: "input",
      });
    } else view.dispatch({ selection: { anchor: doc.length }, scrollIntoView: true, userEvent: "select.pointer" });
    view.focus();
  };
  // Capture: ahead of CodeMirror's own handler, which would start a drag selection.
  view.scrollDOM.addEventListener("mousedown", onDown, true);
  return { destroy: () => view.scrollDOM.removeEventListener("mousedown", onDown, true) };
});

function imageInput(): Extension {
  return EditorView.domEventHandlers({
    paste(e, view) {
      const files = [...(e.clipboardData?.files ?? [])];
      if (!takeImages(view, files, view.state.selection.main.head)) return false;
      e.preventDefault();
      return true;
    },
    drop(e, view) {
      const files = [...(e.dataTransfer?.files ?? [])];
      if (!files.some(isStorableImage)) return false;
      e.preventDefault();
      const pos = view.posAtCoords({ x: e.clientX, y: e.clientY }) ?? view.state.selection.main.head;
      takeImages(view, files, pos);
      return true;
    },
  });
}

/** Insert → Image…: picks an image file and copies it into the attachments folder. */
export async function pickAndInsertImage(view: EditorView) {
  await linkImagesWhenSaved(view, () => api.pickImage(newImageStem()));
  view.focus();
}

// ---------- State factory ----------

export interface EditorHooks {
  /** A code file's text as last saved, for its change marks (see changemarks.ts). */
  savedText?: () => string | null | undefined;
  /** `local` is false for text copied in from elsewhere (the other split pane, the file on disk). */
  onChange: (doc: Text, local: boolean) => void;
  onCursor: (line: number, col: number) => void;
  /** The indent (or the note/code mode) changed, e.g. picked in the status bar or after a rename. */
  onIndent?: () => void;
  /** Local (non-synced) document transactions, for mirroring into a split pane. */
  onTransactions?: (trs: readonly Transaction[]) => void;
  /** Bookmarks changed: set or taken off (`local`), or moved by an edit. */
  onBookmarks?: (lines: number[], local: boolean) => void;
  /** Failures in async editor work, such as saving a pasted image. */
  onError?: (e: unknown) => void;
  /** Images saved for this note after the view moved on to another note. */
  /** Asked before images are stored for this note; false calls it off. */
  beforeImages?: () => Promise<boolean>;
  onLateImages?: (names: string[], pos: number) => void;
}

/** Everything that makes the editor a Markdown note. */
const noteMode: Extension = [
  // Whole words only, so double-clicking a space doesn't light up every other space. Code has its own (occurrences.ts).
  highlightSelectionMatches({ wholeWords: true }),
  // Tab indents by one tab; nested list levels line up with their guides.
  indentUnit.of("\t"),
  EditorState.tabSize.of(4),
  // No indented code blocks: a Tab-indented line is plain indented text with guides.
  // Fenced ``` blocks are the way to write code.
  // Code blocks are highlighted in the language after the fence (```python); each language
  // loads the first time a note uses it.
  markdown({ base: markdownLanguage, codeLanguages: languages, extensions: [{ remove: ["IndentedCode"] }] }),
  liveMarks,
  videoPaste,
  htmlListPaste,
  autoLanguage,
  // Before noteKeys, so Enter picks a suggestion while the list is open.
  calloutCompletion,
  noteKeys,
  imageInput(),
  clickBelowEnd,
];

const mode = new Compartment();
const modeFor = (path: string, text: string): Extension =>
  // Notes always wrap; code files as Settings say (codeFile).
  isMarkdownFile(path) ? [noteMode, EditorView.lineWrapping] : [codeFile(baseName(path), text), codeKeys];

/** Switches a state to the mode its file's name, or the language picked for it, calls for. */
export const modeEffects = (path: string, text: string) => [
  mode.reconfigure(modeFor(path, text)),
  ...(isMarkdownFile(path) ? [] : languageParts(baseName(path))),
];

/** The editor state for a file; `path` decides whether it opens as a note or as code. */
export function createState(doc: string, hooks: EditorHooks, path = "Note.md"): EditorState {
  const extensions: Extension[] = [
    history(),
    drawSelection(),
    mode.of(modeFor(path, doc)),
    diffMarks,
    // "Compare with disk" shows the saved text as a tab of its own, which can't be edited.
    EditorState.readOnly.of(path.startsWith("disk:")),
    syntaxHighlighting(highlight),
    minimapHighlighter.of(highlight),
    minimap,
    look,
    placeholder("Start typing…"),
    findKeys,
    findPanel,
    hooksFacet.of(hooks),
    savedTextFacet.of(hooks.savedText ?? (() => undefined)),
    keymap.of([...defaultKeymap, ...historyKeymap, { key: "F3", run: nextHit, shift: previousHit, scope: "editor search-panel", preventDefault: true }, ...searchKeymap, indentWithTab]),
    EditorView.updateListener.of((u) => {
      if (u.docChanged) {
        const local = u.transactions.filter((tr) => tr.docChanged && !tr.annotation(syncAnnotation));
        hooks.onChange(u.state.doc, local.length > 0);
        if (local.length) hooks.onTransactions?.(local);
      }
      const was = u.startState, now = u.state;
      const lines = bookmarkedLines(now);
      if (lines.join() !== bookmarkedLines(was).join()) {
        const local = u.transactions.some((tr) => tr.effects.some((e) => e.is(setBookmarks)) && !tr.annotation(syncAnnotation));
        hooks.onBookmarks?.(lines, local);
      }
      if (
        was.facet(indentUnit) !== now.facet(indentUnit) ||
        was.tabSize !== now.tabSize ||
        isCode(was) !== isCode(now) ||
        indentSource(was) !== indentSource(now)
      ) {
        hooks.onIndent?.();
      }
      if (u.docChanged || u.selectionSet) {
        const head = u.state.selection.main.head;
        const line = u.state.doc.lineAt(head);
        hooks.onCursor(line.number, head - line.from + 1);
      }
    }),
  ];
  return EditorState.create({ doc, extensions });
}
