// The closest brackets around the cursor.

import { expect, it } from "vitest";
import { EditorState } from "@codemirror/state";
import { ensureSyntaxTree, LanguageDescription } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { bracketsAround, loneBrackets } from "./brackets";

const python = await LanguageDescription.matchFilename(languages, "a.py")!.load();

/** The text from the opening to the closing bracket around "|". */
function around(text: string, extensions = [python as never]) {
  const head = text.indexOf("|");
  const state = EditorState.create({ doc: text.replace("|", ""), extensions });
  ensureSyntaxTree(state, state.doc.length, 5000);
  const r = bracketsAround(state, head);
  return r && state.sliceDoc(r.open, r.close + 1);
}

it("finds the closest pair, over pairs that ended before the cursor", () => {
  expect(around("f(a, g(1), b|b, [2])")).toBe("(a, g(1), bb, [2])");
  expect(around("f(a, [x, y|y], b)")).toBe("[x, yy]");
  expect(around("d = {\n  'a': 1,\n  'b': 2|2,\n}")).toBe("{\n  'a': 1,\n  'b': 22,\n}");
});

it("leaves out brackets in strings and comments", () => {
  expect(around('f("(", a|a, ")")')).toBe('("(", aa, ")")');
  expect(around("f(1, # :)\n  a|a)")).toBe("(1, # :)\n  aa)");
});

it("finds nothing outside brackets, in an unclosed one, or right by a bracket", () => {
  expect(around("a|a + f(1)")).toBeNull();
  expect(around("f(1) + a|a")).toBeNull();
  expect(around("f(a|a")).toBeNull();
  // Left to bracketMatching.
  expect(around("f(|aa)")).toBeNull();
});

it("works in plain text", () => {
  expect(around("log (step o|ne) done", [])).toBe("(step one)");
});

/** The text with "!" before each bracket without a pair. */
function lone(text: string) {
  const state = EditorState.create({ doc: text, extensions: [python as never] });
  let out = text;
  for (const pos of loneBrackets(state, 5000)!.reverse()) out = out.slice(0, pos) + "!" + out.slice(pos);
  return out;
}

it("finds brackets without a pair", () => {
  expect(lone("f(a, [1, 2], {3: 4})")).toBe("f(a, [1, 2], {3: 4})");
  expect(lone("x = load(a\ny = 1")).toBe("x = load!(a\ny = 1");
  expect(lone("x = a)\ny = (1)")).toBe("x = a!)\ny = (1)");
  expect(lone("f(a, [b)")).toBe("f(a, ![b)");
  expect(lone('f("(") # :)')).toBe('f("(") # :)');
});
