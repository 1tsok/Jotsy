// Code block languages: the name after the opening fence (```python) picks the highlighting.
// The block shows it as a label in its corner; a click on the label picks another. Whenever a
// block without a language is edited (typed, pasted or wrapped into), the language is guessed
// from the code and written after the fence. Plain text picked by hand is written as ```text
// so it stays plain.

import { syntaxTree } from "@codemirror/language";
import { LanguageDescription } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import type { EditorState } from "@codemirror/state";
import { chosenLanguage } from "./langchoice";
import { EditorView, ViewPlugin, WidgetType, type ViewUpdate } from "@codemirror/view";

/** An opening or closing fence line: indentation, the fence, and the info string. */
export const FENCE_RE = /^(\s*)(`{3,}|~{3,})(.*)$/;

/** Languages listed first in the picker, in this order. */
const COMMON = [
  "Python",
  "JavaScript",
  "TypeScript",
  "JSON",
  "C#",
  "C++",
  "Shell",
  "PowerShell",
  "SQL",
  "YAML",
  "HTML",
  "CSS",
  "XML",
  "Markdown",
  "Lua",
  "Java",
  "Go",
  "Rust",
];

/** Names written after the fence where the language's own name wouldn't do. */
const FENCE_NAMES: Record<string, string> = {
  JavaScript: "js",
  TypeScript: "ts",
  "C#": "csharp",
  "C++": "cpp",
  Shell: "bash",
};

/** The word to write after the fence for a language: short, one word, understood elsewhere too. */
export function fenceName(desc: LanguageDescription): string {
  if (FENCE_NAMES[desc.name]) return FENCE_NAMES[desc.name];
  const lower = desc.name.toLowerCase();
  if (!/\s/.test(lower) && desc.alias.includes(lower)) return lower;
  const alias = desc.alias.filter((a) => !/\s/.test(a)).sort((a, b) => a.length - b.length)[0];
  return alias ?? lower.replace(/\s+/g, "-");
}

/** The fence name for plain text picked by hand; the other words also mean plain text. */
export const PLAIN = "text";
const PLAIN_WORDS = new Set([PLAIN, "plain", "plaintext", "txt", "none"]);

/** The language an info string names, if Jotsy knows it. */
export function languageOf(info: string): LanguageDescription | null {
  const word = info.trim().split(/\s+/)[0] ?? "";
  if (!word || PLAIN_WORDS.has(word.toLowerCase())) return null;
  return LanguageDescription.matchLanguageName(languages, word, true);
}

/** The language of a file: the one picked for its kind, or by its name. */
export function fileLanguage(name: string): LanguageDescription | null {
  const chosen = chosenLanguage(name);
  if (chosen === PLAIN) return null;
  return languages.find((l) => l.name === chosen) ?? languageByName(name);
}

export function languageByName(name: string): LanguageDescription | null {
  return LanguageDescription.matchFilename(languages, name) ?? LanguageDescription.matchFilename(languages, name.toLowerCase());
}

/** The label a block shows: the language's name, the info string as written, or "Plain text". */
export function languageLabel(info: string): string {
  const word = info.trim().split(/\s+/)[0] ?? "";
  if (!word || PLAIN_WORDS.has(word.toLowerCase())) return "Plain text";
  return languageOf(word)?.name ?? word;
}

// ---------- Guessing ----------

/** Signs of each language, each worth a point; the best score of 2 or more wins. */
const SIGNS: [string, RegExp[]][] = [
  [
    "python",
    [
      /^\s*def\s+\w+\s*\(.*\)\s*(->\s*[\w[\], ]+)?:\s*$/m,
      /^\s*class\s+\w+(\(.*\))?:\s*$/m,
      /^\s*(import\s+[\w.]+(\s+as\s+\w+)?|from\s+[\w.]+\s+import\s+)/m,
      /^\s*(if|elif|for|while|with|try|except)\b.*:\s*$/m,
      /\bself\.\w+/,
      /\b(None|True|False)\b/,
      /^\s*#(?!include|!).*/m,
      /\bprint\(/,
    ],
  ],
  [
    "js",
    [
      /\b(const|let|var)\s+[\w{[]/,
      /=>/,
      /\bfunction\b\s*\w*\s*\(/,
      /\bconsole\.\w+\(/,
      /\b(async|await)\b/,
      /\b(null|undefined)\b/,
      /===|!==/,
      /;\s*$/m,
      /`[^`]*\$\{[^}]+\}[^`]*`/,
    ],
  ],
  ["ts", [/\binterface\s+\w+\s*\{/, /:\s*(string|number|boolean|void|any)\b/, /\btype\s+\w+\s*=/, /<\w+>\(/]],
  [
    "csharp",
    [
      /\b(public|private|protected|internal)\s+(static\s+|override\s+|virtual\s+)*(class|void|int|string|float|bool|double)\b/,
      /^\s*using\s+[\w.]+;\s*$/m,
      /\bnamespace\s+[\w.]+/,
      /\[SerializeField\]|\bMonoBehaviour\b/,
      /\b(Debug\.Log|Console\.Write(Line)?)\(/,
      /\bnew\s+\w+(<[\w, ]+>)?\(/,
    ],
  ],
  ["cpp", [/^\s*#include\s*[<"]/m, /\bstd::/, /\b(cout|cin)\s*<</, /\bint\s+main\s*\(/]],
  [
    "sql",
    [
      /\bSELECT\b[\s\S]+\bFROM\b/i,
      /\b(INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM|CREATE\s+TABLE)\b/i,
      /\bWHERE\b/i,
      /\b(GROUP|ORDER)\s+BY\b/i,
      /\b(INNER|LEFT|RIGHT)?\s*JOIN\b/i,
    ],
  ],
  [
    "powershell",
    [
      /\b(Get|Set|New|Remove|Write|Invoke|Start|Stop|Test|Add)-[A-Z]\w+/,
      /\$_\b|\$\(\$/,
      /\s-(Filter|Path|Recurse|Force|Name|ErrorAction)\b/,
      /\|\s*(ForEach-Object|Where-Object|Select-Object)\b/,
    ],
  ],
  [
    "bash",
    [
      /^#!.*\b(ba|z)?sh\b/,
      /^\s*(echo|cd|export|sudo|ls|grep|cat|chmod|mkdir|rm|cp|mv|curl|apt|brew|npm|git|ffmpeg)\b/m,
      /\$\{?\w+\}?|\$\(/,
      /;\s*then\b|^\s*(fi|done|esac)\s*$/m,
      /^\s*for\s+\w+\s+in\b.*;\s*do\b|^\s*do\s*$/m,
    ],
  ],
  ["yaml", [/^\s*[\w-]+:\s+\S/m, /^\s*-\s+[\w-]+:\s/m, /^\s*[\w-]+:\s*$/m, /^---\s*$/m]],
  ["html", [/^\s*<!DOCTYPE html>/im, /<\/?(html|head|body|div|span|p|a|ul|li|script|style)\b[^>]*>/i]],
  ["xml", [/^\s*<\?xml\b/, /<\/[\w:-]+>\s*$/m]],
  ["css", [/^\s*[.#]?[\w-]+(\s*[,>+~]\s*[.#]?[\w-]+)*\s*\{\s*$/m, /^\s*[\w-]+\s*:\s*[^;{]+;\s*$/m, /^\s*\}\s*$/m]],
  ["lua", [/\blocal\s+\w+\s*=/, /\bfunction\b[^)]*\)[\s\S]*\bend\b/, /\bthen\b[\s\S]*\bend\b/, /~=/]],
];

/** The language `code` is most likely written in, as a fence name; null when unsure. */
export function guessLanguage(code: string): string | null {
  const text = code.trim();
  if (!text) return null;
  // JSON is certain or not at all.
  if (/^[[{]/.test(text)) {
    try {
      JSON.parse(text);
      return "json";
    } catch {}
  }
  let best: string | null = null;
  let bestScore = 1;
  for (const [lang, signs] of SIGNS) {
    let score = signs.reduce((n, re) => n + (re.test(text) ? 1 : 0), 0);
    // TypeScript is JavaScript plus types.
    if (lang === "ts") score = score ? score + (SIGNS[1][1].some((re) => re.test(text)) ? 1 : 0) : 0;
    if (score > bestScore) {
      best = lang;
      bestScore = score;
    }
  }
  return best;
}

// ---------- Blocks ----------

/** A fenced code block: its opening fence line, its code, and the info string. */
type CodeBlock = { fenceFrom: number; fenceTo: number; info: string; code: string; from: number; to: number };

/** The fenced code block whose opening fence starts the line at `lineFrom`. */
export function codeBlockAt(state: EditorState, pos: number): CodeBlock | null {
  let found: CodeBlock | null = null;
  syntaxTree(state).iterate({
    from: pos,
    to: pos,
    enter: (node) => {
      if (found) return false;
      if (node.name !== "FencedCode") return;
      const fence = state.doc.lineAt(node.from);
      const m = fence.text.match(FENCE_RE);
      if (!m) return false;
      const text = node.node.getChild("CodeText");
      found = {
        fenceFrom: fence.from,
        fenceTo: fence.to,
        info: m[3],
        code: text ? state.sliceDoc(text.from, text.to) : "",
        from: node.from,
        to: node.to,
      };
      return false;
    },
  });
  return found;
}

/** Writes `lang` (a fence name) after the opening fence at `fenceFrom`. */
export function setCodeLanguage(view: EditorView, fenceFrom: number, lang: string) {
  const line = view.state.doc.lineAt(fenceFrom);
  const m = line.text.match(FENCE_RE);
  if (!m) return;
  const from = line.from + m[1].length + m[2].length;
  view.dispatch({ changes: { from, to: line.to, insert: lang }, userEvent: "input.language" });
}

// ---------- Picker ----------

export interface LanguagePickOption {
  value: string;
  label: string;
  hint?: string;
}

type Picker = (options: LanguagePickOption[]) => Promise<string | null>;
let picker: Picker | null = null;

/** The app's list dialog, set once at startup (this module can't import the app store). */
export function setLanguagePicker(p: Picker) {
  picker = p;
}

/** Every language, the common ones first. */
function allLanguages(): LanguageDescription[] {
  const common = COMMON.map((n) => languages.find((l) => l.name === n)).filter((l): l is LanguageDescription => !!l);
  const rest = languages.filter((l) => !COMMON.includes(l.name)).sort((a, b) => a.name.localeCompare(b.name));
  return [...common, ...rest];
}

/** Every language for a file, by name; "text" is plain text. */
export function fileLanguageOptions(name: string): LanguagePickOption[] {
  const now = fileLanguage(name)?.name ?? PLAIN;
  return [{ value: PLAIN, label: "Plain text" }, ...allLanguages().map((l) => ({ value: l.name, label: l.name }))].map((o) => ({
    ...o,
    hint: o.value === now ? "Current" : undefined,
  }));
}

/** Every language for the picker: the guess first, then plain text, the common ones, the rest. */
function pickOptions(guess: string | null, current: string): LanguagePickOption[] {
  const currentName = languageOf(current)?.name;
  const opts: LanguagePickOption[] = [];
  const guessDesc = guess ? languageOf(guess) : null;
  if (guessDesc && guessDesc.name !== currentName) opts.push({ value: fenceName(guessDesc), label: guessDesc.name, hint: "Detected" });
  const isPlain = !current.trim() || PLAIN_WORDS.has(current.trim().split(/\s+/)[0].toLowerCase());
  opts.push({ value: PLAIN, label: "Plain text", hint: isPlain ? "Current" : undefined });
  for (const l of allLanguages()) {
    if (l === guessDesc && l.name !== currentName) continue;
    opts.push({ value: fenceName(l), label: l.name, hint: l.name === currentName ? "Current" : undefined });
  }
  // Keys must be unique in the list.
  const seen = new Set<string>();
  return opts.filter((o) => (seen.has(o.value) ? false : (seen.add(o.value), true)));
}

/** Opens the language list for the block whose opening fence is at `fenceFrom`. */
export async function pickCodeLanguage(view: EditorView, fenceFrom: number) {
  const block = codeBlockAt(view.state, fenceFrom);
  if (!block || !picker) return;
  const choice = await picker(pickOptions(guessLanguage(block.code), block.info));
  if (choice === null) return view.focus();
  // The note may have changed while the list was open: find the block again.
  const now = codeBlockAt(view.state, view.state.doc.lineAt(Math.min(fenceFrom, view.state.doc.length)).from);
  if (now && now.fenceFrom === block.fenceFrom) setCodeLanguage(view, now.fenceFrom, choice);
  view.focus();
}

/** The label in a code block's corner, in place of its opening fence. */
export class CodeLangWidget extends WidgetType {
  constructor(readonly label: string) {
    super();
  }
  eq(o: CodeLangWidget) {
    return o.label === this.label;
  }
  toDOM(view: EditorView) {
    const row = document.createElement("span");
    row.className = "cm-code-lang-row";
    const btn = document.createElement("button");
    btn.className = "cm-code-lang";
    btn.type = "button";
    btn.title = "Code language";
    btn.textContent = this.label;
    btn.addEventListener("mousedown", (e) => e.preventDefault());
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      void pickCodeLanguage(view, view.state.doc.lineAt(view.posAtDOM(row)).from);
    });
    row.append(btn);
    return row;
  }
  ignoreEvent() {
    return true;
  }
}

// ---------- Guessing on paste and wrap ----------

/**
 * Wraps the selected lines in a code block, with the language guessed from them. Returns false
 * when nothing is selected, so the caller inserts an empty block instead.
 */
export function wrapInCodeBlock(view: EditorView): boolean {
  const { state } = view;
  const sel = state.selection.main;
  if (sel.empty) return false;
  const first = state.doc.lineAt(sel.from);
  // A selection ending at the start of a line doesn't take that line.
  const last = state.doc.lineAt(sel.to > sel.from && sel.to === state.doc.lineAt(sel.to).from ? sel.to - 1 : sel.to);
  const code = state.sliceDoc(first.from, last.to);
  const lang = guessLanguage(code) ?? "";
  const open = "```" + lang + "\n";
  view.dispatch({
    changes: { from: first.from, to: last.to, insert: open + code + "\n```" },
    selection: { anchor: first.from + open.length + code.length },
    scrollIntoView: true,
    userEvent: "input.insert",
  });
  view.focus();
  return true;
}

/**
 * A block without a language gets one as soon as it's edited and the code makes the guess
 * confident: typed, pasted, or wrapped into a block by any menu item. Blocks nobody edits are
 * left alone, so opening a note never changes it.
 */
export const autoLanguage = ViewPlugin.fromClass(
  class {
    spots: number[] = [];
    timer: ReturnType<typeof setTimeout> | undefined;
    constructor(readonly view: EditorView) {}
    update(u: ViewUpdate) {
      if (!u.docChanged) return;
      // Every change moves the remembered spots, even one that isn't the user's (a reload from
      // disk, the other split pane): left unmapped they would point past the end of the note.
      this.spots = this.spots.map((p) => u.changes.mapPos(p));
      if (!u.transactions.some((tr) => tr.isUserEvent("input") || tr.isUserEvent("delete") || tr.isUserEvent("move")))
        return;
      if (u.transactions.some((tr) => tr.isUserEvent("input.language"))) return;
      u.changes.iterChangedRanges((_fa, _ta, fromB, toB) => this.spots.push(fromB, toB));
      clearTimeout(this.timer);
      // Pasted or wrapped code is labelled at once; typing waits for a pause, so the guess sees more.
      const typing = u.transactions.some((tr) => tr.isUserEvent("input.type") || tr.isUserEvent("delete"));
      this.timer = setTimeout(() => this.label(), typing ? 700 : 0);
    }
    label() {
      const { view } = this;
      const spots = this.spots;
      this.spots = [];
      const done = new Set<number>();
      for (const pos of spots) {
        if (pos > view.state.doc.length) continue;
        const block = codeBlockAt(view.state, pos);
        if (!block || done.has(block.fenceFrom) || block.info.trim()) continue;
        done.add(block.fenceFrom);
        const lang = guessLanguage(block.code);
        if (lang) setCodeLanguage(view, block.fenceFrom, lang);
      }
    }
    destroy() {
      clearTimeout(this.timer);
    }
  },
);
