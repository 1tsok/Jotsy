// Files that aren't notes (.json, .py, .log…) open as code: monospace, highlighted by file
// type, with none of the Markdown preview, keys or menus, which would garble them.

import {
  ChangeSet,
  Compartment,
  EditorSelection,
  EditorState,
  Facet,
  Prec,
  StateEffect,
  countColumn,
  type Line,
  type Range,
  type ChangeSpec,
  type Extension,
  type StateCommand,
} from "@codemirror/state";
import {
  Decoration,
  EditorView,
  ViewPlugin,
  type DecorationSet,
  type ViewUpdate,
  crosshairCursor,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightTrailingWhitespace,
  highlightWhitespace,
  keymap,
  lineNumbers,
  rectangularSelection,
  type BlockInfo,
} from "@codemirror/view";
import { bookmarks } from "./bookmarks";
import { occurrences } from "./occurrences";
import { checksBrackets, enclosingBrackets, loneBracketMarks } from "./brackets";
import { codeCompletion } from "./codecomplete";
import { changeGutter } from "./changemarks";
import { vscodeKeys } from "./vscodekeys";
import { allowMinimap, minimapExt } from "./minimap";
import { bracketMatching, codeFolding, foldGutter, foldKeymap, indentOnInput, indentUnit } from "@codemirror/language";
import { closeBrackets, closeBracketsKeymap } from "@codemirror/autocomplete";
import { invertedEffects } from "@codemirror/commands";
import { linter, lintGutter, type Diagnostic } from "@codemirror/lint";
import { indentationMarkers } from "@replit/codemirror-indentation-markers";
import { fileLanguage } from "./codelang";
import { chosenLanguage } from "./langchoice";

const codeFacet = Facet.define<boolean, boolean>({ combine: (v) => v.includes(true) });

/** Whether the editor shows a code file rather than a note. */
export const isCode = (state: EditorState) => state.facet(codeFacet);

const languageFacet = Facet.define<boolean, boolean>({ combine: (v) => v.includes(true) });

/** A file in a language Jotsy knows; .txt, .log etc. are plain text, without line numbers and the minimap. */
export const hasLanguage = (state: EditorState) => state.facet(languageFacet);

// ---------- Indentation ----------

/** How a code file indents: with tab characters or with spaces, and how wide one level is. */
export interface Indent {
  tabs: boolean;
  size: number;
}

/** What code files indent with when they don't say themselves. */
export interface IndentDefaults extends Indent {
  /** Follow the file's own indentation when it has any. */
  detect: boolean;
}

export const INDENT_SIZES = [2, 4, 8];

let defaults: IndentDefaults = { tabs: false, size: 4, detect: true };

/** Sets the indent code files open with; see `refreshIndent` for files already open. */
export function setIndentDefaults(d: IndentDefaults) {
  defaults = { ...d };
}

/** Where a file's indent came from: the file itself, the defaults, .editorconfig, or the user's pick for it. */
export type IndentSource = "file" | "default" | "editorconfig" | "chosen";
const sourceFacet = Facet.define<IndentSource, IndentSource>({ combine: (v) => v[0] ?? "default" });
const indentConf = new Compartment();

const sizeThemes = new Map<number, Extension>();
// The doubled class outranks the note look's tab size, which is !important too.
function sizeTheme(n: number): Extension {
  let t = sizeThemes.get(n);
  if (!t) sizeThemes.set(n, (t = EditorView.theme({ ".cm-content.cm-content": { tabSize: `${n} !important` } })));
  return t;
}

const indentExt = (i: Indent, source: IndentSource): Extension => [
  indentUnit.of(i.tabs ? "\t" : " ".repeat(i.size)),
  EditorState.tabSize.of(i.size),
  sizeTheme(i.size),
  sourceFacet.of(source),
];

/**
 * What the file indents with, going by its first indented line; null when nothing is.
 * A tab's width isn't in the file, so tabs get `tabSize`.
 */
export function detectIndent(text: string, tabSize = defaults.size): Indent | null {
  const lead = text.match(/^(\t| {2,8})(?=[^\s*])/m)?.[1];
  if (!lead) return null;
  return lead === "\t" ? { tabs: true, size: tabSize } : { tabs: false, size: lead.length };
}

function startIndent(text: string): Extension {
  const found = defaults.detect ? detectIndent(text) : null;
  return found ? indentExt(found, "file") : indentExt({ tabs: defaults.tabs, size: defaults.size }, "default");
}

/** The indent a code file uses now; null for a note. */
export function indentIn(state: EditorState): Indent | null {
  if (!isCode(state)) return null;
  return { tabs: state.facet(indentUnit) === "\t", size: state.tabSize };
}

const pickIndent = StateEffect.define<{ indent: Indent; source: IndentSource }>();

/** Switches a code file to `i`; it keeps it when the defaults change. */
export const chooseIndent = (i: Indent) => pickIndent.of({ indent: i, source: "chosen" });

const indentPicking: Extension = [
  EditorState.transactionExtender.of((tr) => {
    const pick = tr.effects.find((e) => e.is(pickIndent));
    return pick ? { effects: indentConf.reconfigure(indentExt(pick.value.indent, pick.value.source)) } : null;
  }),
  // Undoing a conversion brings the old indent back along with the old text.
  invertedEffects.of((tr) => {
    const before = indentIn(tr.startState);
    if (!tr.docChanged || !before || !tr.effects.some((e) => e.is(pickIndent))) return [];
    return [pickIndent.of({ indent: before, source: tr.startState.facet(sourceFacet) })];
  }),
];

export const indentSource = (state: EditorState): IndentSource => state.facet(sourceFacet);

/**
 * Applies what an .editorconfig says about indentation (null: nothing) to a code file whose
 * indent wasn't picked by hand. A part it leaves out comes from the file or the defaults.
 */
export function ruleIndent(state: EditorState, rule: { tabs?: boolean; size?: number } | null): StateEffect<unknown> | null {
  const source = state.facet(sourceFacet);
  if (!isCode(state) || source === "chosen") return null;
  if (!rule || (rule.tabs === undefined && rule.size === undefined)) {
    return source === "editorconfig" ? indentConf.reconfigure(startIndent(state.doc.toString())) : null;
  }
  const text = state.doc.toString();
  const base = (defaults.detect ? detectIndent(text, rule.size) : null) ?? { tabs: defaults.tabs, size: defaults.size };
  const indent = { tabs: rule.tabs ?? base.tabs, size: rule.size ?? base.size };
  const now = indentIn(state)!;
  if (source === "editorconfig" && now.tabs === indent.tabs && now.size === indent.size) return null;
  return pickIndent.of({ indent, source: "editorconfig" });
}

/** Applies the current defaults to a code file whose indent wasn't picked by hand or set by .editorconfig; null for any other. */
export function refreshIndent(state: EditorState): StateEffect<unknown> | null {
  if (!isCode(state) || state.facet(sourceFacet) === "chosen" || state.facet(sourceFacet) === "editorconfig") return null;
  return indentConf.reconfigure(startIndent(state.doc.toString()));
}

/**
 * Rewrites each line's leading whitespace from the file's current indent to `to`, level by
 * level. Spaces short of a full level (alignment, the ` * ` of doc comments) are kept.
 */
export function reindent(state: EditorState, to: Indent): ChangeSpec[] {
  const tab = state.tabSize;
  const unit = state.facet(indentUnit);
  const level = unit === "\t" ? tab : unit.length;
  const changes: ChangeSpec[] = [];
  for (let n = 1; n <= state.doc.lines; n++) {
    const line = state.doc.line(n);
    const lead = /^[ \t]*/.exec(line.text)![0];
    if (!lead) continue;
    let col = 0;
    for (const ch of lead) col = ch === "\t" ? col + tab - (col % tab) : col + 1;
    const levels = Math.floor(col / level);
    const next = (to.tabs ? "\t".repeat(levels) : " ".repeat(levels * to.size)) + " ".repeat(col % level);
    if (next !== lead) changes.push({ from: line.from, to: line.from + lead.length, insert: next });
  }
  return changes;
}

// ---------- Tab key ----------

/**
 * Tab with nothing selected: one indent at each cursor, wherever it is in the line, as in
 * Notepad++. With spaces it goes to the next indent stop, so text after it lines up in
 * columns. With a selection it returns false, and Tab indents the selected lines as before.
 */
export const insertIndent: StateCommand = ({ state, dispatch }) => {
  if (!isCode(state) || state.selection.ranges.some((r) => !r.empty)) return false;
  const unit = state.facet(indentUnit);
  const tr = state.changeByRange((r) => {
    const line = state.doc.lineAt(r.head);
    const col = countColumn(line.text.slice(0, r.head - line.from), state.tabSize);
    const insert = unit === "\t" ? "\t" : " ".repeat(unit.length - (col % unit.length));
    return { changes: { from: r.head, insert }, range: EditorSelection.cursor(r.head + insert.length) };
  });
  dispatch(state.update(tr, { scrollIntoView: true, userEvent: "input.indent" }));
  return true;
};

// Ahead of the editor's own Tab, which indents the whole line.
const tabKey = Prec.high(keymap.of([{ key: "Tab", run: insertIndent }]));

// ---------- Trailing whitespace ----------

/**
 * Removes spaces and tabs at line ends in a code file; nothing for a note, where two trailing
 * spaces are a line break. With `keepCursorLines` the lines a cursor is on are left, so a
 * space just typed before the next word survives.
 */
export function trimTrailing(state: EditorState, keepCursorLines = false): ChangeSpec[] {
  if (!isCode(state)) return [];
  const keep = new Set(keepCursorLines ? state.selection.ranges.map((r) => state.doc.lineAt(r.head).number) : []);
  const changes: ChangeSpec[] = [];
  for (let n = 1; n <= state.doc.lines; n++) {
    if (keep.has(n)) continue;
    const line = state.doc.line(n);
    const end = /[ \t]+$/.exec(line.text);
    if (end) changes.push({ from: line.from + end.index, to: line.to });
  }
  return changes;
}

// ---------- Final newline ----------

/** What ends a code file: left as is, a line break added if missing, or exactly one line break. */
export type FinalNewline = "off" | "add" | "one";
/** Also "none", which .editorconfig asks for with insert_final_newline = false: no line break at the end. */
export type NewlineMode = FinalNewline | "none";

/**
 * The change that ends a code file the way `mode` says; null if it already does. An empty
 * file stays empty. With `keepCursorLines`, blank lines at the end with a cursor in them stay.
 */
export function finalNewline(state: EditorState, mode: NewlineMode, keepCursorLines = false): ChangeSpec | null {
  const text = state.doc.toString();
  if (mode === "off" || !isCode(state) || !text.trim()) return null;
  const end = text.length;
  // Line breaks, and blank lines between them, after the last text.
  let from = /(\n[ \t]*)*$/.exec(text)!.index;
  const typing = keepCursorLines && state.selection.ranges.some((r) => r.head > from);
  if (mode === "none") return typing || from === end ? null : { from, to: end, insert: "" };
  if (mode === "add" || typing) from = end;
  if (from === end && text.endsWith("\n")) return null;
  if (text.slice(from) === "\n") return null;
  return { from, to: end, insert: "\n" };
}

/**
 * Everything the save settings ask of a code file, as one change (one undo step): trailing
 * whitespace off, then the final newline; null when there is nothing to do.
 */
export function cleanUp(state: EditorState, opts: { trim: boolean; newline: NewlineMode; keepCursorLines?: boolean }): ChangeSet | null {
  const trimmed = state.update({ changes: opts.trim ? trimTrailing(state, opts.keepCursorLines) : [] });
  const nl = finalNewline(trimmed.state, opts.newline, opts.keepCursorLines);
  const changes = nl ? trimmed.changes.compose(ChangeSet.of(nl, trimmed.state.doc.length)) : trimmed.changes;
  return changes.empty ? null : changes;
}

// ---------- Whitespace ----------

/**
 * Which whitespace code files show: none, only spaces and tabs at line ends, the spaces and
 * tabs inside the selection (as VS Code does by default), or all of it.
 */
export type Whitespace = "off" | "trailing" | "selection" | "all";

let whitespace: Whitespace = "selection";
const whitespaceConf = new Compartment();

// Doubled classes outrank CodeMirror's own look for these.
const whitespaceLook = EditorView.theme({
  // A small faint dot in the middle of each space, as in VS Code.
  ".cm-highlightSpace.cm-highlightSpace": {
    background:
      "radial-gradient(circle at 50% 52%, color-mix(in srgb, var(--text-3) 70%, transparent) 1.1px, transparent 1.6px) no-repeat center / 100% 100%",
  },
  ".cm-trailingSpace.cm-trailingSpace": { backgroundColor: "color-mix(in srgb, var(--danger) 22%, transparent)" },
});

const selSpace = Decoration.mark({ class: "cm-highlightSpace" });
const selTab = Decoration.mark({ class: "cm-highlightTab" });

/** Spaces and tabs inside the selection, on the lines on screen. */
function selectedWhitespace(view: EditorView): DecorationSet {
  const marks: Range<Decoration>[] = [];
  for (const r of view.state.selection.ranges) {
    if (r.empty) continue;
    for (const vis of view.visibleRanges) {
      const from = Math.max(r.from, vis.from);
      const to = Math.min(r.to, vis.to);
      if (from >= to) continue;
      const text = view.state.doc.sliceString(from, to);
      for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (ch === " ") marks.push(selSpace.range(from + i, from + i + 1));
        else if (ch === "\t") marks.push(selTab.range(from + i, from + i + 1));
      }
    }
  }
  return Decoration.set(marks, true);
}

const whitespaceInSelection = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = selectedWhitespace(view);
    }
    update(u: ViewUpdate) {
      if (u.selectionSet || u.docChanged || u.viewportChanged) this.decorations = selectedWhitespace(u.view);
    }
  },
  { decorations: (p) => p.decorations },
);

const whitespaceExt = (w: Whitespace): Extension =>
  w === "selection"
    ? [whitespaceInSelection, whitespaceLook]
    : w === "all"
    ? [highlightWhitespace(), highlightTrailingWhitespace(), whitespaceLook]
    : w === "trailing"
      ? [highlightTrailingWhitespace(), whitespaceLook]
      : [];

/** Sets what code files show; see `refreshWhitespace` for files already open. */
export function setWhitespace(w: Whitespace) {
  whitespace = w;
}

/** Shows the current whitespace setting in a code file; null for a note. */
export const refreshWhitespace = (state: EditorState): StateEffect<unknown> | null =>
  isCode(state) ? whitespaceConf.reconfigure(whitespaceExt(whitespace)) : null;

// ---------- Setup ----------

// ---------- Line numbers and wrapping ----------

let showNumbers = true;
let wrapLines = false;
const numbersConf = new Compartment();
const wrapConf = new Compartment();

/**
 * A click on a line number selects the line, Shift+click up to it, and a drag selects the lines
 * it passes, each with its line break, as in other code editors.
 */
function selectLines(view: EditorView, block: BlockInfo, e: Event): boolean {
  const me = e as MouseEvent;
  if (me.button !== 0) return false;
  const doc = view.state.doc;
  const start = me.shiftKey ? doc.lineAt(view.state.selection.main.anchor) : doc.lineAt(block.from);
  const select = (end: Line) => {
    const after = (l: Line) => (l.number < doc.lines ? doc.line(l.number + 1).from : l.to);
    view.dispatch({
      selection: end.number >= start.number ? { anchor: start.from, head: after(end) } : { anchor: after(start), head: end.from },
      userEvent: "select.pointer",
    });
  };
  select(doc.lineAt(block.from));
  const move = (m: MouseEvent) => {
    const at = view.lineBlockAtHeight(Math.max(0, m.clientY - view.documentTop));
    select(view.state.doc.lineAt(at.from));
  };
  const up = () => {
    window.removeEventListener("mousemove", move);
    window.removeEventListener("mouseup", up);
  };
  window.addEventListener("mousemove", move);
  window.addEventListener("mouseup", up);
  view.focus();
  return true;
}

const numbersExt = (on: boolean): Extension =>
  on ? [lineNumbers({ domEventHandlers: { mousedown: selectLines } }), highlightActiveLineGutter()] : [];
const wrapExt = (on: boolean): Extension => (on ? EditorView.lineWrapping : []);

let showGuides = true;
const guidesConf = new Compartment();
// A faint line per indent level; the block holding the cursor's is drawn brighter.
const guidesExt = (on: boolean): Extension =>
  on
    ? indentationMarkers({
        highlightActiveBlock: true,
        markerType: "fullScope",
        thickness: 1,
        colors: { light: "var(--border)", dark: "var(--border)", activeLight: "var(--text-3)", activeDark: "var(--text-3)" },
      })
    : [];

let showMinimap = true;
const minimapConf = new Compartment();

/** Sets whether code files show the minimap; see `refreshMinimap` for files already open. */
export function setMinimap(on: boolean) {
  showMinimap = on;
  allowMinimap(on);
}
export const refreshMinimap = (state: EditorState): StateEffect<unknown> | null =>
  hasLanguage(state) ? minimapConf.reconfigure(minimapExt(showMinimap)) : null;

/** Sets whether code files show indent guides; see `refreshGuides` for files already open. */
export function setIndentGuides(on: boolean) {
  showGuides = on;
}
export const refreshGuides = (state: EditorState): StateEffect<unknown> | null =>
  isCode(state) ? guidesConf.reconfigure(guidesExt(showGuides)) : null;

/** Sets whether code files show line numbers; see `refreshNumbers` for files already open. */
export function setLineNumbers(on: boolean) {
  showNumbers = on;
}
export const refreshNumbers = (state: EditorState): StateEffect<unknown> | null =>
  hasLanguage(state) ? numbersConf.reconfigure(numbersExt(showNumbers)) : null;

/** Sets whether long lines in code files wrap; see `refreshWrap` for files already open. */
export function setWrapCode(on: boolean) {
  wrapLines = on;
}
export const refreshWrap = (state: EditorState): StateEffect<unknown> | null =>
  isCode(state) ? wrapConf.reconfigure(wrapExt(wrapLines)) : null;

// Folding arrows: a chevron, turned for a folded block.
function foldMarker(open: boolean): HTMLElement {
  const el = document.createElement("span");
  el.className = open ? "cm-fold-open" : "cm-fold-closed";
  el.title = open ? "Fold" : "Unfold";
  el.innerHTML =
    '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>';
  return el;
}

// ---------- JSON ----------

class JsonError {
  constructor(
    readonly pos: number,
    readonly message: string,
  ) {}
}

/**
 * Checks JSON the way JSON.parse does, but says where it went wrong: the browser's own message
 * often has no position.
 */
export function checkJson(text: string): { pos: number; message: string } | null {
  let i = 0;
  const fail = (message: string): never => {
    throw new JsonError(i, message);
  };
  const ws = () => {
    while (i < text.length && " \t\n\r".includes(text[i])) i++;
  };
  const what = () => (i >= text.length ? "the end" : `“${text[i]}”`);
  const string = () => {
    i++;
    while (text[i] !== '"') {
      if (i >= text.length) fail("This string has no closing quote");
      const c = text.charCodeAt(i);
      if (c < 0x20) fail("A line break or control character in a string");
      if (text[i] === "\\") {
        i++;
        if (text[i] === "u") {
          if (!/^[0-9a-fA-F]{4}$/.test(text.slice(i + 1, i + 5))) fail("\\u needs four hex digits");
          i += 4;
        } else if (!'"\\/bfnrt'.includes(text[i] ?? "")) fail("Unknown escape in a string");
      }
      i++;
    }
    i++;
  };
  const value = (): void => {
    ws();
    const c = text[i];
    if (c === "{") {
      i++;
      ws();
      if (text[i] === "}") return void i++;
      for (;;) {
        ws();
        if (text[i] !== '"') fail(`Expected a name in quotes, found ${what()}`);
        string();
        ws();
        if (text[i] !== ":") fail(`Expected “:”, found ${what()}`);
        i++;
        value();
        ws();
        if (text[i] === ",") {
          i++;
          ws();
          if (text[i] === "}") fail("A comma before “}”: JSON has no trailing commas");
          continue;
        }
        if (text[i] === "}") return void i++;
        fail(`Expected “,” or “}”, found ${what()}`);
      }
    }
    if (c === "[") {
      i++;
      ws();
      if (text[i] === "]") return void i++;
      for (;;) {
        value();
        ws();
        if (text[i] === ",") {
          i++;
          ws();
          if (text[i] === "]") fail("A comma before “]”: JSON has no trailing commas");
          continue;
        }
        if (text[i] === "]") return void i++;
        fail(`Expected “,” or “]”, found ${what()}`);
      }
    }
    if (c === '"') return string();
    const literal = /true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
    literal.lastIndex = i;
    const m = literal.exec(text);
    if (!m) fail(`Expected a value, found ${what()}`);
    i += m![0].length;
  };
  try {
    value();
    ws();
    if (i < text.length) fail(`Unexpected ${what()} after the end`);
    return null;
  } catch (e) {
    if (e instanceof JsonError) return { pos: Math.min(e.pos, text.length), message: e.message };
    throw e;
  }
}

/** The problem with a JSON file's text; null when it's valid (or empty). */
export function jsonProblem(state: EditorState): { pos: number; message: string } | null {
  const text = state.doc.toString();
  return text.trim() ? checkJson(text) : null;
}

const jsonLint: Extension = [
  linter(
    (view): Diagnostic[] => {
      const p = jsonProblem(view.state);
      if (!p) return [];
      const len = view.state.doc.length;
      // The character it stopped at; the last one when it ran out of text.
      const from = Math.max(0, Math.min(p.pos, len - 1));
      return [{ from, to: Math.min(from + 1, len), severity: "error", message: p.message }];
    },
    { delay: 400 },
  ),
  lintGutter(),
];

export const isJsonName = (name: string) => /\.json$/i.test(name);

const jsonFacet = Facet.define<boolean, boolean>({ combine: (v) => v.includes(true) });
/** Whether the editor shows JSON: it gets Format and Minify JSON. */
export const isJson = (state: EditorState) => state.facet(jsonFacet);

/**
 * JSON laid out again: indented with `indent` (one level), or on one line when null. Works on
 * the text, not on parsed values, so big numbers and repeated keys stay exactly as written.
 * Null when the text isn't valid JSON.
 */
export function layoutJson(text: string, indent: string | null): string | null {
  if (checkJson(text)) return null;
  let out = "";
  let depth = 0;
  const nl = () => (indent === null ? "" : "\n" + indent.repeat(depth));
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      let j = i + 1;
      while (text[j] !== '"') j += text[j] === "\\" ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j;
    } else if (c === "{" || c === "[") {
      let j = i + 1;
      while (/\s/.test(text[j])) j++;
      if (text[j] === (c === "{" ? "}" : "]")) {
        out += c + text[j];
        i = j;
      } else {
        depth++;
        out += c + nl();
      }
    } else if (c === "}" || c === "]") {
      depth--;
      out += nl() + c;
    } else if (c === ",") out += "," + nl();
    else if (c === ":") out += indent === null ? ":" : ": ";
    else if (!/\s/.test(c)) out += c;
  }
  return out;
}

/** Format JSON (or Minify): one undo step. False with a message when the JSON isn't valid. */
export function formatJson(view: EditorView, minify = false): string | null {
  const state = view.state;
  const text = state.doc.toString();
  const unit = state.facet(indentUnit);
  const laid = layoutJson(text, minify ? null : unit);
  if (laid === null) {
    const p = jsonProblem(state);
    return p ? `Can't format: ${p.message} (line ${state.doc.lineAt(p.pos).number}).` : "Can't format: this isn't JSON.";
  }
  const out = laid + (text.endsWith("\n") ? "\n" : "");
  if (out !== text) view.dispatch({ changes: { from: 0, to: text.length, insert: out }, userEvent: "input.format", scrollIntoView: true });
  return null;
}

/** The darker background of code. Plain text (.txt, .log…) keeps a note's. */
const codeBackground = EditorView.theme({
  "&.cm-editor": { backgroundColor: "var(--bg-code)" },
  ".cm-gutters.cm-gutters": { backgroundColor: "var(--bg-code)" },
});

/** Without line numbers, plain text keeps clear of the window's edge as a note does. */
const plainLook = EditorView.theme({ ".cm-line.cm-line.cm-line": { paddingLeft: "calc(var(--gap-6) - 4px)" } });

const codeLook = EditorView.theme({
  ".cm-scroller": { fontFamily: "var(--font-mono)", fontVariantLigatures: "none", lineHeight: "var(--lh-code)" },
  // Code uses the whole width from the left, next to its line numbers, unlike a note's centered column.
  // The left gap is on the lines, not the content: CodeMirror draws a selection from the
  // lines' padding edge, so this way it starts where the text does.
  ".cm-content.cm-content": { fontSize: "var(--fs-code)", maxWidth: "none", margin: "0", padding: "0 var(--gap-4) 0 0" },
  ".cm-line.cm-line": { paddingLeft: "var(--gap-2)" },
  ".cm-gutters": { backgroundColor: "var(--bg-editor)", border: "none", color: "var(--text-3)", fontSize: "calc(var(--fs-code) * 0.91)" },
  ".cm-lineNumbers .cm-gutterElement": { padding: "0 6px 0 2px", minWidth: "3ch", cursor: "pointer", userSelect: "none" },
  ".cm-activeLineGutter": { backgroundColor: "transparent", color: "var(--text-1)" },
  // Not under the lines' left gap: the highlight starts where the text does, as a selection does.
  ".cm-activeLine": { backgroundColor: "color-mix(in srgb, var(--text-1) 4%, transparent)", backgroundClip: "content-box" },
  // Indent guides on the left edge of their column (the plugin draws them half a character in),
  // and above the current line's highlight and the selection, as in VS Code.
  ".cm-indent-markers::before": { left: "calc(var(--gap-2) - 0.5ch)", zIndex: "0" },
  ".cm-foldGutter .cm-gutterElement": { display: "flex", alignItems: "center", justifyContent: "center", width: "14px", cursor: "pointer" },
  // Arrows show under the pointer; a folded block keeps its arrow.
  ".cm-fold-open": { opacity: "0", transition: "opacity 0.15s" },
  ".cm-gutters:hover .cm-fold-open": { opacity: "1" },
  ".cm-fold-closed": { display: "inline-flex", transform: "rotate(-90deg)", color: "var(--text-1)" },
  ".cm-foldPlaceholder": { backgroundColor: "var(--hover)", border: "none", color: "var(--text-2)", padding: "0 4px", margin: "0 2px" },
  "&.cm-focused .cm-matchingBracket": { backgroundColor: "var(--hover)", outline: "1px solid color-mix(in srgb, var(--text-1) 45%, transparent)", outlineOffset: "-1px" },
  "&.cm-focused .cm-nonmatchingBracket": { backgroundColor: "color-mix(in srgb, var(--danger) 25%, transparent)" },
  ".cm-lintRange-error": { backgroundImage: "none", textDecoration: "wavy underline var(--danger)", textUnderlineOffset: "3px" },
  ".cm-lint-marker": { width: "0.9em", height: "0.9em" },
  ".cm-tooltip-lint": { backgroundColor: "var(--bg-popover)", border: "1px solid var(--border)", borderRadius: "var(--radius-sm)" },
});

/**
 * What goes with `codeFile` when it takes the place of another setup: CodeMirror keeps the old
 * contents of compartments inside it. That's right for the indent, but not for these.
 */
export const languageParts = (name: string): StateEffect<unknown>[] => {
  const known = !!fileLanguage(name);
  return [numbersConf.reconfigure(numbersExt(known && showNumbers)), minimapConf.reconfigure(minimapExt(known && showMinimap))];
};

/** The editor setup for the code file `name` holding `text`. */
export function codeFile(name: string, text: string): Extension {
  const language = new Compartment();
  const desc = fileLanguage(name);
  const json = desc?.name === "JSON" && (isJsonName(name) || !!chosenLanguage(name));
  const ready = desc?.support;
  // Each language loads the first time a file uses it; until then the text is plain.
  const loader = ViewPlugin.define((view) => {
    let gone = false;
    if (desc && !ready) {
      desc.load().then(
        (support) => {
          if (!gone) view.dispatch({ effects: language.reconfigure(support) });
        },
        (e) => console.error(e),
      );
    }
    return { destroy: () => void (gone = true) };
  });
  return [
    codeFacet.of(true),
    languageFacet.of(!!desc),
    indentConf.of(startIndent(text)),
    indentPicking,
    tabKey,
    whitespaceConf.of(whitespaceExt(whitespace)),
    bookmarks,
    numbersConf.of(numbersExt(!!desc && showNumbers)),
    changeGutter,
    guidesConf.of(guidesExt(showGuides)),
    minimapConf.of(minimapExt(!!desc && showMinimap)),
    wrapConf.of(wrapExt(wrapLines)),
    highlightActiveLine(),
    occurrences,
    codeFolding(),
    desc ? foldGutter({ markerDOM: foldMarker }) : [],
    bracketMatching(),
    enclosingBrackets,
    desc && checksBrackets(desc.name) ? loneBracketMarks : [],
    codeCompletion(desc?.name ?? null),
    closeBrackets(),
    indentOnInput(),
    // Alt+drag selects a column.
    rectangularSelection(),
    crosshairCursor(),
    keymap.of([...closeBracketsKeymap, ...foldKeymap]),
    vscodeKeys,
    json ? [jsonLint, jsonFacet.of(true)] : [],
    language.of(ready ?? []),
    loader,
    codeLook,
    desc ? codeBackground : plainLook,
    // An image can't go into code, and CodeMirror would insert a dropped SVG as text.
    EditorView.domEventHandlers({
      drop(e) {
        if (!e.dataTransfer?.files.length) return false;
        e.preventDefault();
        return true;
      },
    }),
  ];
}
