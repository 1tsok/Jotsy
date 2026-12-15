import { EditorView } from "@codemirror/view";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "./api";
import { createState } from "./editor";
import { watchFileDrops } from "./filedrop";

// jsdom lays nothing out; the editor measures text once it draws.
Range.prototype.getClientRects = () => [] as unknown as DOMRectList;

const file = (name: string, type = "") => new File(["dropped text"], name, { type });

/** jsdom has no DragEvent or DataTransfer; these are the parts the app reads. */
function fire(type: string, target: EventTarget, files: File[], types = ["Files"]) {
  const e = new MouseEvent(type, { bubbles: true, cancelable: true });
  const dataTransfer = { files, types, items: files.map((f) => ({ type: f.type })), dropEffect: "none", getData: () => "" };
  Object.defineProperty(e, "dataTransfer", { value: dataTransfer });
  target.dispatchEvent(e);
  return e as MouseEvent & { dataTransfer: typeof dataTransfer };
}

describe("watchFileDrops", () => {
  let allowed = true;
  let stop: () => void;
  let view: EditorView;
  const open = vi.fn();
  const onTarget = vi.fn();
  const sent = vi.spyOn(api, "droppedNotes").mockImplementation(async (f, dir) => ({ paths: f.map((x) => `${dir}/${x.name}`) }));
  const saved = vi.spyOn(api, "saveAttachment").mockImplementation(async (name) => name);

  beforeEach(() => {
    allowed = true;
    vi.clearAllMocks();
    stop = watchFileDrops({ canDrop: () => allowed, dirAt: () => "Dir", onTarget, open, onError: (e) => { throw e; } });
    view = new EditorView({ parent: document.body, state: createState("Note", { onChange: () => {}, onCursor: () => {} }) });
    view.posAtCoords = (() => 4) as typeof view.posAtCoords;
  });
  afterEach(() => {
    view.destroy();
    stop();
  });

  it("opens notes in order and leaves other files out", async () => {
    const e = fire("drop", document.body, [file("a.md"), file("b.TXT"), file("c.pdf"), file("d.markdown")]);
    expect(e.defaultPrevented).toBe(true);
    await vi.waitFor(() => expect(open).toHaveBeenCalledWith({ paths: ["Dir/a.md", "Dir/b.TXT", "Dir/d.markdown"] }));
  });

  it("never inserts a dropped file's text into the note", async () => {
    for (const f of [file("a.md"), file("data.json", "application/json")]) {
      expect(fire("drop", view.contentDOM, [f]).defaultPrevented).toBe(true);
    }
    await new Promise((r) => setTimeout(r, 50));
    expect(view.state.doc.toString()).toBe("Note");
    expect(open).toHaveBeenCalledTimes(1);
  });

  it("leaves images on a note to the editor, even next to a note file", async () => {
    fire("drop", view.contentDOM, [file("p.png", "image/png"), file("a.md")]);
    await vi.waitFor(() => expect(view.state.doc.toString()).toMatch(/!\[\]\(.+\.png\)/));
    expect(saved).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith({ paths: ["Dir/a.md"] });
  });

  it("blocks an image dropped outside a note", () => {
    expect(fire("drop", document.body, [file("p.png", "image/png")]).defaultPrevented).toBe(true);
    expect(saved).not.toHaveBeenCalled();
  });

  it("ignores drags that carry no files", () => {
    expect(fire("dragover", document.body, [], ["application/x-jotsy-paths"]).defaultPrevented).toBe(false);
    expect(fire("drop", document.body, [], ["text/plain"]).defaultPrevented).toBe(false);
  });

  it("points at the target folder only for drags that may hold notes", () => {
    fire("dragover", document.body, [file("a.md", "text/markdown")]);
    expect(onTarget).toHaveBeenLastCalledWith("Dir");
    fire("dragover", document.body, [file("p.png", "image/png")]);
    expect(onTarget).toHaveBeenLastCalledWith(null);
    fire("dragover", document.body, [file("a.md")]);
    fire("drop", document.body, [file("a.md")]);
    expect(onTarget).toHaveBeenLastCalledWith(null);
  });

  it("takes nothing behind a dialog", () => {
    allowed = false;
    expect(fire("dragover", document.body, []).dataTransfer.dropEffect).toBe("none");
    expect(fire("drop", view.contentDOM, [file("p.png", "image/png"), file("a.md")]).defaultPrevented).toBe(true);
    expect(sent).not.toHaveBeenCalled();
    expect(saved).not.toHaveBeenCalled();
  });
});
