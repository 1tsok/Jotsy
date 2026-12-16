// Files that aren't notes (.json, .py, .log…) open as code: monospace, highlighted by file
// type, with none of the Markdown preview, keys or menus, which would garble them.

import { Compartment, EditorState, Facet, type Extension } from "@codemirror/state";
import { EditorView, ViewPlugin } from "@codemirror/view";
import { indentUnit } from "@codemirror/language";
import { fileLanguage } from "./codelang";

const codeFacet = Facet.define<boolean, boolean>({ combine: (v) => v.includes(true) });

/** Whether the editor shows a code file rather than a note. */
export const isCode = (state: EditorState) => state.facet(codeFacet);

/** What the file indents with, going by its first indented line. */
export function indentOf(text: string): string {
  return text.match(/^(\t| {2,8})(?=[^\s*])/m)?.[1] ?? "    ";
}

const codeLook = EditorView.theme({
  ".cm-scroller": { fontFamily: "var(--font-mono)" },
  ".cm-content": { fontSize: "0.9em", tabSize: "4 !important" },
});

/** The editor setup for the code file `name` holding `text`. */
export function codeFile(name: string, text: string): Extension {
  const language = new Compartment();
  const desc = fileLanguage(name);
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
    indentUnit.of(indentOf(text)),
    EditorState.tabSize.of(4),
    language.of(ready ?? []),
    loader,
    codeLook,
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
