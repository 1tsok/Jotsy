// Recent files: where they live, shown short, and the full list with a way to clear it.

import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "./api";
import { app, folderHint } from "./app.svelte";

afterEach(() => vi.restoreAllMocks());

describe("recent files", () => {
  it("show where a file lives by its last two folders", () => {
    expect(folderHint("D:\\Projects\\shot_010\\logs\\render.log")).toBe("…\\shot_010\\logs");
    expect(folderHint("C:\\Tools\\config.json")).toBe("C:\\Tools");
    expect(folderHint("C:/Users/me/maya/userSetup.py")).toBe("…\\me\\maya");
  });

  it("open a file from the full list, or clear it", async () => {
    const list = ["D:\\a\\b\\c\\one.py", "D:\\x\\two.log"];
    vi.spyOn(api, "recentFiles").mockResolvedValue(list);
    const opened = vi.spyOn(api, "openRecent").mockResolvedValue("ext:D:\\x\\two.log");
    const open = vi.spyOn(app, "open").mockResolvedValue(undefined as never);
    const cleared = vi.spyOn(api, "clearRecent").mockResolvedValue();

    let picking = app.pickRecent();
    await vi.waitFor(() => expect(app.modal?.kind).toBe("pick"));
    const m = app.modal as { options: { value: string; label: string; hint?: string }[] };
    expect(m.options.map((o) => o.label)).toEqual(["one.py", "two.log", "Clear recent files"]);
    expect(m.options[0].hint).toBe("…\\b\\c");
    app.closeModal(list[1]);
    await picking;
    expect(opened).toHaveBeenCalledWith(list[1]);
    expect(open).toHaveBeenCalledWith("ext:D:\\x\\two.log", { newTab: true });

    picking = app.pickRecent();
    await vi.waitFor(() => expect(app.modal?.kind).toBe("pick"));
    const options = (app.modal as { options: { value: string }[] }).options;
    app.closeModal(options[options.length - 1].value);
    await picking;
    expect(cleared).toHaveBeenCalled();
    expect(app.recent).toEqual([]);
  });

  it("drop a file that's gone, saying so", async () => {
    vi.spyOn(api, "openRecent").mockRejectedValue("D:\\gone.txt is no longer there.");
    vi.spyOn(api, "recentFiles").mockResolvedValue([]);
    const fail = vi.spyOn(app, "fail");
    await app.openRecent("D:\\gone.txt");
    expect(fail).toHaveBeenCalledWith("D:\\gone.txt is no longer there.");
    await vi.waitFor(() => expect(app.recent).toEqual([]));
  });
});
