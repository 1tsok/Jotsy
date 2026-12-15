import { describe, expect, it } from "vitest";
import { isNewer, parseRelease } from "./updates";

describe("isNewer", () => {
  it("compares versions by number, not as text", () => {
    expect(isNewer("1.2.0", "1.1.0")).toBe(true);
    expect(isNewer("v1.10.0", "1.9.3")).toBe(true);
    expect(isNewer("2.0.0", "1.9.9")).toBe(true);
    expect(isNewer("1.1.1", "1.1.0")).toBe(true);
  });

  it("is false for the same or an older version", () => {
    expect(isNewer("v1.1.0", "1.1.0")).toBe(false);
    expect(isNewer("1.0.9", "1.1.0")).toBe(false);
    expect(isNewer("1.9.0", "1.10.0")).toBe(false);
  });

  it("puts a pre-release before its release", () => {
    expect(isNewer("1.2.0", "1.2.0-beta.1")).toBe(true);
    expect(isNewer("1.2.0-beta.1", "1.2.0")).toBe(false);
  });

  it("is false for something that isn't a version", () => {
    expect(isNewer("nightly", "1.1.0")).toBe(false);
  });
});

describe("parseRelease", () => {
  const url = "https://github.com/1tsok/Jotsy/releases/tag/v1.2.0";

  it("reads the version and the page", () => {
    expect(parseRelease({ tag_name: "v1.2.0", html_url: url })).toEqual({ version: "1.2.0", url });
  });

  it("refuses answers that aren't a Jotsy release", () => {
    expect(parseRelease(null)).toBeNull();
    expect(parseRelease({ message: "API rate limit exceeded" })).toBeNull();
    expect(parseRelease({ tag_name: "nightly", html_url: url })).toBeNull();
    expect(parseRelease({ tag_name: "v1.2.0", html_url: "https://example.com/" })).toBeNull();
  });
});
