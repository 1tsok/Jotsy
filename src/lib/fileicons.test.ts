import { describe, expect, it } from "vitest";
import { fileIcon } from "./fileicons";

describe("file icons", () => {
  it("tell file types apart", () => {
    const label = (p: string) => fileIcon(p).label;
    expect(label("Code/Ideas.md")).toBe("Note");
    expect(label("ext:C:\\logs\\iPrtSc-log.txt")).toBe("Note");
    expect(label("ext:C:\\logs\\render.log")).toBe("Log");
    expect(label("ext:D:\\tools\\i_retarget_ui.py")).toBe("Code");
    expect(label("config.json")).toBe("Code");
    expect(label("shots.csv")).toBe("Table");
    expect(label("disk:ext:D:\\tools\\a.py")).toBe("As saved on disk, read-only");
  });
});
