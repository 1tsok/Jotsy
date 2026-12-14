// Editing keys around hidden marks and list markers, run through the editor's real keymaps.
// Concrete cases first, then a matrix (line type × formatting × cursor × key × next line)
// checked against invariants, so new artifacts like a stray "~~" or "-" show up here.

import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { EditorView, runScopeHandlers } from "@codemirror/view";
import { createState } from "./editor";

beforeAll(() => {
  // jsdom has no layout; CodeMirror only needs these to exist.
  const rects = () => Object.assign([], { item: () => null }) as unknown as DOMRectList;
  Range.prototype.getClientRects = rects;
  Range.prototype.getBoundingClientRect = () => new DOMRect();
  Element.prototype.scrollIntoView ??= () => {};
});

let views: EditorView[] = [];
afterEach(() => {
  views.forEach((v) => v.destroy());
  views = [];
});

/** An editor holding `doc`, with the cursor at "|" (removed from the text). */
function editor(doc: string): EditorView {
  const at = doc.indexOf("|");
  const view = new EditorView({
    state: createState(doc.replace("|", ""), { onChange() {}, onCursor() {} }),
    parent: document.body,
  });
  views.push(view);
  view.dispatch({ selection: { anchor: at } });
  return view;
}

type Key =
  | "Enter"
  | "Shift-Enter"
  | "Backspace"
  | "Delete"
  | "Mod-d"
  | "Mod-Backspace"
  | "Mod-Delete"
  | "Shift-Home"
  | "Shift-End";

function press(view: EditorView, key: Key): boolean {
  const name = key.replace(/^(Shift|Mod)-/, "");
  const event = new KeyboardEvent("keydown", {
    key: name,
    shiftKey: key.startsWith("Shift-"),
    ctrlKey: key.startsWith("Mod-"),
    bubbles: true,
    cancelable: true,
  });
  return runScopeHandlers(view, event, "editor");
}

/** The document with "|" at the cursor. */
function text(view: EditorView): string {
  const doc = view.state.doc.toString();
  const head = view.state.selection.main.head;
  return doc.slice(0, head) + "|" + doc.slice(head);
}

function after(doc: string, ...keys: Key[]): string {
  const view = editor(doc);
  for (const k of keys) press(view, k);
  return text(view);
}

describe("Enter inside inline marks", () => {
  it("at the end of struck text starts a clean item", () => {
    expect(after("- ~~abc def|~~", "Enter")).toBe("- ~~abc def~~\n- |");
  });
  it("in the middle closes and reopens the marks", () => {
    expect(after("- ~~abc |def~~", "Enter")).toBe("- ~~abc~~\n- |~~def~~");
  });
  it("handles nested marks", () => {
    expect(after("- ~~**abc def|**~~", "Enter")).toBe("- ~~**abc def**~~\n- |");
  });
  it("on a plain line leaves no marks behind", () => {
    expect(after("==abc|==", "Enter")).toBe("==abc==\n|");
  });
});

describe("Delete at the end of a line", () => {
  it("removes an empty item below", () => {
    expect(after("- ~~abc|~~\n- \n- next", "Delete")).toBe("- ~~abc~~|\n- next");
  });
  it("joins the next item without its marker", () => {
    expect(after("- ~~abc|~~\n- [ ] next", "Delete")).toBe("- ~~abc~~|next");
  });
  it("joins plain lines as before", () => {
    expect(after("abc|\ndef", "Delete")).toBe("abc|def");
  });
  it("inside struck text keeps the marks", () => {
    expect(after("- ~~a|bc~~\n- next", "Delete")).toBe("- ~~a|c~~\n- next");
  });
});

describe("deleting all of the formatted text", () => {
  it("takes the marks along with a word delete", () => {
    expect(after("- ~~abc|~~", "Mod-Backspace")).toBe("- |");
    expect(after("- ~~abc~~|", "Mod-Backspace")).toBe("- |");
    expect(after("- ~~|abc~~", "Mod-Delete")).toBe("- |");
  });
  it("joins the next item without its marker on Ctrl+Delete at the line end", () => {
    expect(after("- ~~abc|~~\n- next", "Mod-Delete")).toBe("- ~~abc~~|next");
  });
  it("leaves no space inside the marks after a word delete", () => {
    expect(after("- ~~abc def|~~", "Mod-Backspace")).toBe("- ~~abc|~~");
  });
  it("takes the marks along with a selection to the line start", () => {
    expect(after("~~abc|~~", "Shift-Home", "Backspace")).toBe("|");
    expect(after("~~abc~~|", "Shift-Home", "Backspace")).toBe("|");
  });
  it("keeps the marks when text is left", () => {
    expect(after("~~abc de|f~~", "Shift-Home", "Backspace")).toBe("|~~f~~");
    expect(after("x ~~abc|~~", "Mod-Backspace")).toBe("x |");
  });
});

// ---------- Matrix ----------

const KINDS = ["", "- ", "- [ ] ", "- [x] ", "1. ", "\t- ", "> ", "# "];
const CONTENTS = ["abc def", "~~abc def~~", "**abc def**", "==abc def==", "~~**abc def**~~"];
const NEXT = ["- next", "- [ ] next", "", "next", "- "];
/** Key sequences pressed from each cursor position. */
const ACTIONS: Key[][] = [
  ["Enter"],
  ["Shift-Enter"],
  ["Backspace"],
  ["Delete"],
  ["Mod-d"],
  ["Mod-Backspace"],
  ["Mod-Delete"],
  ["Shift-Home", "Backspace"],
  ["Shift-End", "Delete"],
];
/** Where the cursor goes, as an offset into the first line. */
const POSITIONS: Record<string, (line: string) => number> = {
  "text start": (l) => l.indexOf("abc"),
  "text end": (l) => l.indexOf("def") + 3,
  "between words": (l) => l.indexOf("def"),
  "mid word": (l) => l.indexOf("c"),
  "line end": (l) => l.length,
};

const MARKUP_RE = /^[\t ]*(?:(?:[-*+]|\d+[.)])(?:[\t ]+\[[ xX]\])?(?=[\t ]|$)|>|#{1,6}(?=[\t ]|$))?[\t ]*/;

/** What is wrong with the document after a key press; empty if nothing. */
function problems(doc: string, before: string, keys: Key[]): string[] {
  const out: string[] = [];
  for (const line of doc.split("\n")) {
    const body = line.slice(line.match(MARKUP_RE)![0].length);
    for (const mark of ["~~", "==", "**"]) {
      if (body.split(mark).length % 2 === 0) out.push(`unbalanced ${mark} in ${JSON.stringify(line)}`);
    }
    if (/^(?:~~|\*\*|==)+[\t ]*$/.test(body)) out.push(`marks alone on ${JSON.stringify(line)}`);
    if (/[-#>]|\d[.)]/.test(body)) out.push(`markup inside ${JSON.stringify(line)}`);
  }
  // Letters of the text only: a checkbox's "x" is markup.
  const letters = (s: string) =>
    s
      .split("\n")
      .map((l) => l.slice(l.match(MARKUP_RE)![0].length))
      .join("")
      .replace(/[^a-z]/g, "");
  const deletes = keys.some((k) => /Backspace|Delete/.test(k));
  const oneChar = keys.length === 1 && (keys[0] === "Backspace" || keys[0] === "Delete");
  if (oneChar) {
    if (letters(before).length - letters(doc).length > 1) out.push("deleted more than one letter");
  } else if (deletes) {
    // What is left reads in the same order: deleting never moves or adds letters.
    const left = letters(doc);
    let i = 0;
    for (const ch of letters(before)) if (ch === left[i]) i++;
    if (i < left.length) out.push("letters added or moved");
  } else if (letters(before) !== letters(doc)) {
    out.push("letters changed");
  }
  return out;
}

describe("matrix", () => {
  for (const kind of KINDS) {
    it(`line kind ${JSON.stringify(kind)}`, () => {
      const failures: string[] = [];
      for (const content of CONTENTS)
        for (const next of NEXT)
          for (const [where, pos] of Object.entries(POSITIONS))
            for (const keys of ACTIONS) {
              const first = kind + content;
              const doc = first + "\n" + next;
              const at = pos(first);
              const view = editor(doc.slice(0, at) + "|" + doc.slice(at));
              for (const k of keys) press(view, k);
              const result = view.state.doc.toString();
              for (const p of problems(result, doc, keys)) {
                failures.push(`${keys.join(" + ")} at ${where} of ${JSON.stringify(doc)} → ${JSON.stringify(result)}: ${p}`);
              }
              view.destroy();
              views.pop();
            }
      if (failures.length) console.log(failures.join("\n"));
      expect(failures.length, "see the log above for every failing case").toBe(0);
    });
  }
});
