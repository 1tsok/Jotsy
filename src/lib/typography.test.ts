// Editor fonts and sizes: what's kept, stepping, and zooming the size the open file uses.

import { beforeEach, describe, expect, it } from "vitest";
import { app } from "./app.svelte";
import { comboOf, hotkeys } from "./hotkeys.svelte";
import { applyTypography, DEFAULT_TYPOGRAPHY, loadTypography, MAX_SIZE, MIN_SIZE, saveTypography, stepSize } from "./typography";

const css = (name: string) => document.documentElement.style.getPropertyValue(name);

beforeEach(() => {
  localStorage.removeItem("jotsy.typography");
  app.typography = { ...DEFAULT_TYPOGRAPHY };
  app.active = null;
});

describe("saved typography", () => {
  it("comes back as saved", () => {
    const t = { noteFont: "literata", codeFont: "jetbrains", spacing: "compact", noteSize: 18, codeSize: 12 } as const;
    saveTypography(t);
    expect(loadTypography()).toEqual(t);
  });

  it("falls back to the defaults for anything missing, unknown or broken", () => {
    expect(loadTypography()).toEqual(DEFAULT_TYPOGRAPHY);
    localStorage.setItem("jotsy.typography", JSON.stringify({ noteFont: "papyrus", noteSize: 500, codeSize: "9", spacing: "relaxed" }));
    expect(loadTypography()).toEqual({ ...DEFAULT_TYPOGRAPHY, spacing: "relaxed" });
    for (const bad of ["{", "null"]) {
      localStorage.setItem("jotsy.typography", bad);
      expect(loadTypography()).toEqual(DEFAULT_TYPOGRAPHY);
    }
  });
});

it("steps sizes on whole pixels, within limits", () => {
  expect([stepSize(13.5, 1), stepSize(13.5, -1), stepSize(15, 1), stepSize(15, -1)]).toEqual([14, 13, 16, 14]);
  expect(stepSize(MAX_SIZE, 1)).toBe(MAX_SIZE);
  expect(stepSize(MIN_SIZE, -1)).toBe(MIN_SIZE);
});

it("sets the page's variables", () => {
  applyTypography({ ...DEFAULT_TYPOGRAPHY, noteFont: "inter", codeFont: "jetbrains", spacing: "compact" });
  expect(css("--font-text")).toContain("Inter Variable");
  expect(css("--font-mono")).toContain("JetBrains Mono Variable");
  expect([css("--fs-text"), css("--fs-code"), css("--lh-text"), css("--lh-code")]).toEqual(["15px", "13.5px", "1.45", "1.35"]);
});

describe("zoom", () => {
  it("changes notes' size in a note, code's in a code file, and goes back", () => {
    app.active = "a.md";
    app.zoom(1);
    expect(app.typography).toMatchObject({ noteSize: 16, codeSize: 13.5 });
    app.active = "a.py";
    app.zoom(-1);
    expect(app.typography).toMatchObject({ noteSize: 16, codeSize: 13 });
    expect(loadTypography()).toMatchObject({ noteSize: 16, codeSize: 13 });
    app.zoom(0);
    expect(app.typography).toMatchObject({ noteSize: 16, codeSize: 13.5 });
  });

  it("does nothing with no file open", () => {
    app.zoom(1);
    expect(app.typography).toEqual(DEFAULT_TYPOGRAPHY);
  });

  it("has its keys, on the number pad too", () => {
    const command = (code: string) => hotkeys.command(comboOf(new KeyboardEvent("keydown", { code, ctrlKey: true })));
    expect(["Equal", "NumpadAdd", "Minus", "NumpadSubtract", "Digit0"].map(command)).toEqual(["zoomIn", "zoomIn", "zoomOut", "zoomOut", "zoomReset"]);
  });
});
