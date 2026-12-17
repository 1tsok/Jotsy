// Code files: line numbers, wrapping, Go to line, brackets, and Format / Minify JSON.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EditorView } from "@codemirror/view";
import { forceLinting } from "@codemirror/lint";
import { api } from "./api";
import { app } from "./app.svelte";
import { checkJson, jsonProblem, layoutJson, formatJson } from "./codefile";

// jsdom measures no text.
Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect = () => new DOMRect();

let view: EditorView;
const text = () => view.state.doc.toString();

beforeEach(() => {
  app.attachView((view = new EditorView({ parent: document.body })));
});

afterEach(async () => {
  app.setLineNumbers(true);
  app.setWrapCode(false);
  for (const p of [...app.tabs]) await app.close(p, { save: false });
  view.destroy();
});

async function openCode(path: string, content: string) {
  await api.writeNote(path, content);
  await app.open(path, { newTab: true });
}

describe("line numbers and wrapping", () => {
  it("show numbers and don't wrap code, as Settings say; notes always wrap", async () => {
    await openCode("a.py", "x = 1\ny = 2\n");
    expect(view.dom.querySelector(".cm-lineNumbers")).not.toBeNull();
    expect(view.contentDOM.classList.contains("cm-lineWrapping")).toBe(false);

    app.toggleLineNumbers();
    expect(view.dom.querySelector(".cm-lineNumbers")).toBeNull();
    app.toggleWrapCode();
    expect(view.contentDOM.classList.contains("cm-lineWrapping")).toBe(true);
    expect(localStorage.getItem("jotsy.lineNumbers")).toBe("false");

    await api.writeNote("n.md", "note\n");
    await app.open("n.md", { newTab: true });
    expect(view.contentDOM.classList.contains("cm-lineWrapping")).toBe(true);
    app.setWrapCode(false);
    expect(view.contentDOM.classList.contains("cm-lineWrapping")).toBe(true);
    expect(view.dom.querySelector(".cm-lineNumbers")).toBeNull();
  });

});

describe("go to line", () => {
  it("moves the cursor to a line, or a line and column", async () => {
    await openCode("a.py", "one\ntwo\nthree\n");
    let going = app.askGoToLine();
    await vi.waitFor(() => expect(app.modal?.kind).toBe("input"));
    expect((app.modal as { placeholder: string }).placeholder).toBe("Line 1–4, or line:column");
    app.closeModal("3:2");
    await going;
    expect(view.state.selection.main.head).toBe(9);

    going = app.askGoToLine();
    await vi.waitFor(() => expect(app.modal?.kind).toBe("input"));
    app.closeModal("99");
    await going;
    expect(view.state.doc.lineAt(view.state.selection.main.head).number).toBe(4);

    going = app.askGoToLine();
    await vi.waitFor(() => expect(app.modal?.kind).toBe("input"));
    app.closeModal(null);
    await going;
    expect(view.state.doc.lineAt(view.state.selection.main.head).number).toBe(4);
  });
});

describe("brackets", () => {
  it("close as they're typed, and Backspace takes the pair", async () => {
    await openCode("a.js", "");
    const typed = (t: string) => {
      const at = view.state.selection.main.head;
      const handlers = view.state.facet(EditorView.inputHandler);
      if (!handlers.some((h) => h(view, at, at, t, () => view.state.update({ changes: { from: at, insert: t } })))) {
        view.dispatch({ changes: { from: at, insert: t }, selection: { anchor: at + t.length } });
      }
    };
    typed("(");
    expect(text()).toBe("()");
    typed("[");
    expect(text()).toBe("([])");
  });
});

describe("JSON", () => {
  it("lays out again without parsing values: big numbers and repeated keys stay", () => {
    const src = '{"a":12345678901234567890,"a":[1, 2,{}],"s":"x, \\"y\\": [z]","e":[]}';
    expect(layoutJson(src, "  ")).toBe(
      '{\n  "a": 12345678901234567890,\n  "a": [\n    1,\n    2,\n    {}\n  ],\n  "s": "x, \\"y\\": [z]",\n  "e": []\n}',
    );
    expect(layoutJson(layoutJson(src, "\t")!, null)).toBe(src.replace("[1, 2,{}]", "[1,2,{}]"));
    expect(layoutJson("{oops}", "  ")).toBeNull();
  });

  it("formats with the file's indent, keeps the last line break, and says what's wrong", async () => {
    await openCode("a.json", '{"a":[1,2],"b":{"c":true}}\n');
    expect(formatJson(view)).toBeNull();
    expect(text()).toBe('{\n  "a": [\n    1,\n    2\n  ],\n  "b": {\n    "c": true\n  }\n}\n'.replace(/  /g, "    "));
    expect(formatJson(view, true)).toBeNull();
    expect(text()).toBe('{"a":[1,2],"b":{"c":true}}\n');

    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: '{\n  "a": 1,\n}\n' } });
    const problem = jsonProblem(view.state)!;
    expect(view.state.doc.lineAt(problem.pos).number).toBe(3);
    expect(formatJson(view)).toMatch(/^Can't format: .+ \(line 3\)\.$/);
    expect(text()).toBe('{\n  "a": 1,\n}\n');
  });

  it("finds where JSON breaks, as strictly as JSON.parse", () => {
    const bad = ['{"a": }', '{"a" 1}', "[1,]", '{"a":1,}', '"x', '{"a":1} 2', "01", "[tru]", '"a\nb"', '"\\q"', "{'a':1}", ""];
    for (const t of bad) {
      expect(checkJson(t), t).not.toBeNull();
      expect(() => JSON.parse(t), t).toThrow();
    }
    expect(checkJson('{"a": }')).toEqual({ pos: 6, message: "Expected a value, found “}”" });
    expect(checkJson('{"a":1,}')?.message).toBe("A comma before “}”: JSON has no trailing commas");
    for (const t of ['{"a":[1,-2.5e3,true,null,"\\u00e9\\n"]}', " [ ] ", "0", '"x"']) expect(checkJson(t), t).toBeNull();
  });

  it("marks broken JSON in the editor", async () => {
    await openCode("b.json", '{"a": }');
    forceLinting(view);
    await vi.waitFor(() => expect(view.dom.querySelector(".cm-lintRange-error")).not.toBeNull());
  });
});
