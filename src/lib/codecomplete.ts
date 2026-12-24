// Suggestions in code files: the language's own words where CodeMirror knows them (Python,
// JavaScript, CSS, HTML, SQL…) and the words already in the file. They open while typing, from
// the second letter, or on Ctrl+Space.

import {
  acceptCompletion,
  autocompletion,
  closeCompletion,
  completeFromList,
  completionKeymap,
  ifNotIn,
  selectedCompletion,
  type Completion,
  type CompletionContext,
  type CompletionResult,
  type CompletionSource,
} from "@codemirror/autocomplete";
import { syntaxTree } from "@codemirror/language";
import { Prec, type EditorState, type Extension } from "@codemirror/state";
import { EditorView, keymap, type Command } from "@codemirror/view";

let whileTyping = true;
/** Settings → Editor; off leaves Ctrl+Space. */
export const setSuggestWhileTyping = (on: boolean) => void (whileTyping = on);

const MIN_TYPED = 2;
const WORD_BEFORE = /[\p{L}_$][\p{L}\p{N}_$]*$/u;
const WORDS = /[\p{L}_$][\p{L}\p{N}_$]{2,}/gu;
/** Words are taken from this far around the cursor, in characters. */
const REACH = 100_000;

/** Whether suggestions may open here: asked for, or enough of a word typed. */
function wanted(ctx: CompletionContext): boolean {
  if (ctx.explicit) return true;
  if (!whileTyping) return false;
  // Not in a number (0x1f, 10px); right after a sign (HTML's "<") it's up to the language.
  const typed = ctx.matchBefore(/[\p{L}\p{N}_$]+$/u);
  return !typed || (typed.to - typed.from >= MIN_TYPED && !/^\p{N}/u.test(typed.text));
}

function inText(state: EditorState, pos: number): boolean {
  for (let n: ReturnType<ReturnType<typeof syntaxTree>["resolveInner"]> | null = syntaxTree(state).resolveInner(pos, -1); n; n = n.parent)
    if (/string|comment/i.test(n.name)) return true;
  return false;
}

/** The file's words that go on from what's typed, but for those `others` offer here. */
const fileWords = (others: CompletionSource[]): CompletionSource => async (ctx): Promise<CompletionResult | null> => {
  if (!wanted(ctx)) return null;
  const typed = ctx.matchBefore(WORD_BEFORE);
  // In strings and comments only when asked for.
  if (!ctx.explicit && (!typed || inText(ctx.state, ctx.pos))) return null;
  const from = typed?.from ?? ctx.pos;
  const start = Math.max(0, ctx.pos - REACH);
  const offered = new Set((await Promise.all(others.map((s) => s(ctx)))).flatMap((r) => r?.options.map((o) => o.label) ?? []));
  const found = new Set<string>();
  for (const m of ctx.state.sliceDoc(start, ctx.pos + REACH).matchAll(WORDS)) {
    // Not the word being typed.
    const at = start + m.index;
    if (at <= ctx.pos && at + m[0].length >= ctx.pos) continue;
    if (!offered.has(m[0])) found.add(m[0]);
  }
  if (!found.size) return null;
  return { from, options: [...found].map((label) => ({ label })), validFor: /^[\p{L}\p{N}_$]*$/u };
};

/** The language's sources by number: which ones there are depends on the place in the file. */
const languageSource =
  (i: number): CompletionSource =>
  (ctx) => {
    if (!wanted(ctx)) return null;
    const source = ctx.state.languageDataAt<CompletionSource | readonly (string | Completion)[]>("autocomplete", ctx.pos)[i];
    return source ? (typeof source === "function" ? source : completeFromList(source))(ctx) : null;
  };

/** CodeMirror's Python offers only the keywords that start a block or an import. */
const PYTHON_KEYWORDS =
  "and as assert async await break case continue del elif else except finally global in is lambda match nonlocal not or pass raise return with yield";
const fromPythonKeywords = ifNotIn(
  ["String", "FormatString", "Comment", "PropertyName"],
  completeFromList(PYTHON_KEYWORDS.split(" ").map((label) => ({ label, type: "keyword" }))),
);
const pythonKeywords: CompletionSource = (ctx) => (wanted(ctx) ? fromPythonKeywords(ctx) : null);

/** Enter takes the suggestion, unless it's just what is typed already: then it's a new line. */
const enter =
  (accepts: boolean): Command =>
  (view) => {
    const picked = selectedCompletion(view.state);
    if (!picked) return false;
    const { head } = view.state.selection.main;
    const same = view.state.sliceDoc(Math.max(0, head - picked.label.length), head) === picked.label;
    if (accepts && !same) return acceptCompletion(view);
    closeCompletion(view);
    return false;
  };

const look = EditorView.theme({
  ".cm-tooltip.cm-tooltip-autocomplete.cm-code-complete > ul > li": { height: "24px", fontFamily: "var(--font-mono)", fontSize: "var(--fs-ui)" },
  ".cm-code-complete .cm-completionLabel .cm-completionMatchedText": { textDecoration: "none", color: "var(--accent)" },
  ".cm-code-complete .cm-completion-kind": {
    marginLeft: "auto",
    paddingLeft: "var(--gap-4)",
    fontFamily: "var(--font-ui)",
    fontSize: "var(--fs-small)",
    color: "var(--text-3)",
  },
});

const languageSources = [0, 1, 2, 3, 4].map(languageSource);

/** For code files; `language` is its name. In plain text (null) Enter always starts a new line; Tab takes a suggestion. */
export const codeCompletion = (language: string | null): Extension => {
  const sources = language === "Python" ? [...languageSources, pythonKeywords] : languageSources;
  return [
    Prec.highest(
      keymap.of([
        ...completionKeymap.filter((k) => k.key !== "Enter"),
        { key: "Enter", run: enter(language !== null) },
        { key: "Tab", run: acceptCompletion },
      ]),
    ),
    autocompletion({
      override: [...sources, fileWords(sources)],
      defaultKeymap: false,
      icons: false,
      maxRenderedOptions: 50,
      tooltipClass: () => "cm-code-complete",
      addToOptions: [
        {
          position: 90,
          render(c) {
            if (!c.type || c.detail) return null;
            const el = document.createElement("span");
            el.className = "cm-completion-kind";
            el.textContent = c.type;
            return el;
          },
        },
      ],
    }),
    look,
  ];
};
