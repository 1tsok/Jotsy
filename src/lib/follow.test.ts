// Following logs: lines another app writes show up, the view stays put once scrolled up, and
// unsaved edits are never overwritten.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EditorView } from "@codemirror/view";
import { undoDepth } from "@codemirror/commands";
import { api } from "./api";
import { app } from "./app.svelte";

Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect = () => new DOMRect();

let view: EditorView;
const text = () => view.state.doc.toString();
const poll = () => (app as unknown as { pollFollowed(): Promise<void> }).pollFollowed();

beforeEach(() => {
  app.attachView((view = new EditorView({ parent: document.body })));
});

afterEach(async () => {
  for (const p of [...app.tabs]) await app.close(p, { save: false });
  view.destroy();
});

async function openFile(path: string, content: string) {
  await api.writeNote(path, content);
  await app.open(path, { newTab: true });
}

describe("following a file", () => {
  it("follows a .log file and adds what was written, not as an undo step", async () => {
    await openFile("build.log", "start\n");
    await poll();
    expect(app.following.get("build.log")).toBe(true);

    await api.writeNote("build.log", "start\nstep 1\nstep 2\n");
    await poll();
    expect(text()).toBe("start\nstep 1\nstep 2\n");
    expect(app.unsaved.has("build.log")).toBe(false);
    expect(undoDepth(view.state)).toBe(0);
  });

  it("reads on in a big file, and all of it when it starts over", async () => {
    const big = "2026-12-24 INFO a line of the log\n".repeat(40_000);
    await openFile("big.log", big);
    const whole = vi.spyOn(api, "readFile");
    const more = vi.spyOn(api, "readAppended");
    await poll();
    expect([whole.mock.calls.length, more.mock.calls.length]).toEqual([0, 0]);
    for (const [i, end] of ["one\n", "one\ntwo\n"].entries()) {
      await api.writeNote("big.log", big + end);
      await poll();
      expect(text() === big + end).toBe(true);
      expect([whole.mock.calls.length, more.mock.calls.length]).toEqual([0, i + 1]);
      expect(app.unsaved.has("big.log")).toBe(false);
    }
    view.dispatch({ changes: { from: 0, insert: "x" } });
    expect(app.unsaved.has("big.log")).toBe(true);
    view.dispatch({ changes: { from: 0, to: 1 } });
    expect(app.unsaved.has("big.log")).toBe(false);

    await api.writeNote("big.log", "new\n");
    await poll();
    expect(text()).toBe("new\n");
    expect(whole).toHaveBeenCalledTimes(1);
    whole.mockRestore();
    more.mockRestore();
  });

  it("counts new lines while the view stays where the user scrolled, and jumps back on Follow", async () => {
    await openFile("run.log", "a\n");
    await poll();
    app.following.set("run.log", false);
    await api.writeNote("run.log", "a\nb\nc\n");
    await poll();
    expect(text()).toBe("a\nb\nc\n");
    expect(app.newLines.get("run.log")).toBe(2);
    app.setFollow("run.log", true);
    expect(app.newLines.has("run.log")).toBe(false);
    expect(app.following.get("run.log")).toBe(true);
  });

  it("loads a file written anew, as when a log starts over", async () => {
    await openFile("server.log", "old run\nmore\n");
    await poll();
    await api.writeNote("server.log", "new run\n");
    await poll();
    expect(text()).toBe("new run\n");
  });

  it("leaves unsaved edits alone", async () => {
    await openFile("edit.log", "one\n");
    await poll();
    view.dispatch({ changes: { from: 0, insert: "mine " } });
    expect(app.unsaved.has("edit.log")).toBe(true);
    await api.writeNote("edit.log", "one\ntwo\n");
    await poll();
    expect(text()).toBe("mine one\n");
  });

  it("follows other code files only when asked, and stops when asked", async () => {
    await openFile("data.csv", "a,b\n");
    await poll();
    expect(app.following.has("data.csv")).toBe(false);
    await api.writeNote("data.csv", "a,b\n1,2\n");
    await poll();
    expect(text()).toBe("a,b\n");

    // Turning it on checks the file at once.
    app.setFollow("data.csv", true);
    await vi.waitFor(() => expect(text()).toBe("a,b\n1,2\n"));

    app.unfollow("data.csv");
    await api.writeNote("data.csv", "a,b\n1,2\n3,4\n");
    await poll();
    expect(text()).toBe("a,b\n1,2\n");
  });

  it("doesn't follow a .log again after it was turned off", async () => {
    await openFile("quiet.log", "x\n");
    await poll();
    app.unfollow("quiet.log");
    await poll();
    expect(app.following.has("quiet.log")).toBe(false);
  });
});
