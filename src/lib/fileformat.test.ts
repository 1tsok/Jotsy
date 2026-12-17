// The status bar's encoding and line-endings button for code files.

import { describe, expect, it, vi } from "vitest";
import { encodingLabel, formatLabel, type FileFormat } from "./fileformat";
import { formatMenu } from "./menus";
import { api } from "./api";
import { app } from "./app.svelte";
import type { MenuItem } from "./menu";

const crlf: FileFormat = { encoding: "UTF-8", bom: false, eol: "crlf" };
const items = (f: FileFormat) => formatMenu(f).filter((i): i is MenuItem => i !== "sep");
const checked = (list: MenuItem[]) => list.filter((i) => i.checked).map((i) => i.label);

describe("file format", () => {
  it("names encodings and line endings", () => {
    expect(formatLabel(crlf)).toBe("UTF-8 · CRLF");
    expect(formatLabel({ encoding: "UTF-8", bom: true, eol: "lf" })).toBe("UTF-8 with BOM · LF");
    expect(encodingLabel("windows-1251", false)).toBe("Windows-1251");
    expect(encodingLabel("UTF-16LE", true)).toBe("UTF-16 LE");
    expect(encodingLabel("IBM866", false)).toBe("CP866");
  });

  it("checks the file's own format in the menu, offered or not", () => {
    const top = items(crlf);
    expect(top.map((i) => i.label)).toEqual(["Windows (CRLF)", "Unix (LF)", "Encoding"]);
    expect(checked(top)).toEqual(["Windows (CRLF)"]);
    expect(checked(top[2].submenu as MenuItem[])).toEqual(["UTF-8"]);

    const old = items({ encoding: "IBM866", bom: false, eol: "cr" });
    expect(checked(old)).toEqual(["Classic Mac (CR)"]);
    const encodings = old.find((i) => i.label === "Encoding")!.submenu as MenuItem[];
    expect(encodings.map((i) => i.label)).toEqual(["UTF-8", "UTF-8 with BOM", "UTF-16 LE", "Windows-1251", "CP866"]);
    expect(checked(encodings)).toEqual(["CP866"]);
  });

  it("saves the file the new way, or keeps the old one when the text doesn't fit", async () => {
    await api.writeNote("tool.py", "print('→')\n");
    await app.open("tool.py");
    await vi.waitFor(() => expect(app.format).toEqual(crlf));

    await app.setFileFormat({ ...crlf, eol: "lf" });
    expect(app.format).toEqual({ ...crlf, eol: "lf" });
    expect(await api.fileFormat("tool.py")).toEqual({ ...crlf, eol: "lf" });

    const fail = vi.spyOn(app, "fail").mockImplementation(() => {});
    await app.setFileFormat({ encoding: "windows-1251", bom: false, eol: "lf" });
    expect(fail).toHaveBeenCalled();
    expect(app.format).toEqual({ ...crlf, eol: "lf" });
    expect(app.saveStatus).toBe("saved");
  });

  it("has no format for a note", async () => {
    await app.open("Welcome.md");
    expect(app.format).toBeNull();
  });
});
