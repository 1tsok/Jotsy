// Autocomplete for a callout's type: typing "> [!" lists the types with their icons and colors,
// narrowed as you type (aliases count too, so "caut" finds Warning). Deleting back to "[!"
// shows the list again.

import {
  autocompletion,
  completionStatus,
  startCompletion,
  type Completion,
  type CompletionContext,
  type CompletionResult,
} from "@codemirror/autocomplete";
import { EditorView } from "@codemirror/view";
import { CALLOUT_COLORS, CALLOUT_KINDS, calloutIconSvg, type CalloutKind } from "./livemarks";

/** The line up to the cursor: a quote marker, "[!" and the type typed so far. */
const BEFORE_RE = /^[\t ]*>[\t ]*\[!([A-Za-z-]*)$/;

interface CalloutCompletion extends Completion {
  kind: CalloutKind;
}

/** Writes the type and the closing bracket, replacing what was typed and any old type after the cursor. */
function applyType(view: EditorView, c: Completion, from: number, to: number) {
  const line = view.state.doc.lineAt(from);
  const rest = line.text.slice(to - line.from).match(/^[A-Za-z-]*\]?/)![0];
  const end = to + rest.length;
  const tail = line.text.slice(end - line.from);
  const insert = c.label + "]" + (tail.startsWith(" ") ? "" : " ");
  view.dispatch({
    changes: { from, to: end, insert },
    selection: { anchor: from + insert.length + (tail.startsWith(" ") ? 1 : 0) },
    userEvent: "input.complete",
  });
}

export function calloutTypes(ctx: CompletionContext): CompletionResult | null {
  const line = ctx.state.doc.lineAt(ctx.pos);
  const m = line.text.slice(0, ctx.pos - line.from).match(BEFORE_RE);
  if (!m) return null;
  const word = m[1].toLowerCase();
  const options: CalloutCompletion[] = [];
  for (const kind of CALLOUT_KINDS) {
    const alias = kind.aliases.find((a) => a.startsWith(word));
    if (word && !kind.type.startsWith(word) && !alias) continue;
    options.push({
      label: kind.type,
      // The alias that matched, or the first ones, so the other names are easy to discover.
      detail: word && !kind.type.startsWith(word) ? alias : kind.aliases.slice(0, 2).join(", "),
      apply: applyType,
      kind,
    });
  }
  if (!options.length) return null;
  // filter: false: matching is done above (aliases included), so the source runs on every key.
  return { from: ctx.pos - m[1].length, to: ctx.pos, options, filter: false };
}

const completion = autocompletion({
  override: [calloutTypes],
  icons: false,
  addToOptions: [
    {
      position: 20,
      render(c) {
        const kind = (c as CalloutCompletion).kind;
        const el = document.createElement("span");
        el.className = "cm-completion-callout-icon";
        el.style.color = `rgb(${CALLOUT_COLORS[kind.color]})`;
        el.innerHTML = calloutIconSvg(kind);
        return el;
      },
    },
  ],
});

/**
 * The list opens on its own only for typed characters. Deleting back to "> [!" (say, to
 * replace a type) opens it too: the cursor is where a type goes, so the choices should show.
 */
const openAfterDelete = EditorView.updateListener.of((u) => {
  if (!u.docChanged || !u.transactions.some((tr) => tr.isUserEvent("delete"))) return;
  const sel = u.state.selection;
  if (sel.ranges.length > 1 || !sel.main.empty || completionStatus(u.state) !== null) return;
  const line = u.state.doc.lineAt(sel.main.head);
  if (!BEFORE_RE.test(line.text.slice(0, sel.main.head - line.from))) return;
  // Not from inside this update: the view can't take a new transaction until it's done.
  queueMicrotask(() => startCompletion(u.view));
});

export const calloutCompletion = [completion, openAfterDelete];