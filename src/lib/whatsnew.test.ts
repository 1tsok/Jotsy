// What's new after an update: which versions it tells about, and to whom.

import { beforeEach, expect, it } from "vitest";
import { app } from "./app.svelte";
import { notesSince, parseChangelog, unreadNotes, VERSIONS } from "./whatsnew";

const all = parseChangelog("<!-- ## 0.0.1 -->\n## 2.1.0\n\n### Two\n\n- a\r\n- b\n\n## 2.0.0\n### One\n- c\n## 1.9.0\n### Old\n- d\n");
const names = (v: { version: string }[]) => v.map((x) => x.version);

beforeEach(() => localStorage.clear());

it("reads the changelog", () => {
  expect(names(all)).toEqual(["2.1.0", "2.0.0", "1.9.0"]);
  expect(all[0].groups).toEqual([{ title: "Two", items: ["a", "b"] }]);
});

it("covers every version skipped, none ahead of the running one", () => {
  expect(names(notesSince("1.9.0", "2.1.0", all))).toEqual(["2.1.0", "2.0.0"]);
  expect(names(notesSince("1.9.0", "2.0.0", all))).toEqual(["2.0.0"]);
  expect(notesSince("2.1.0", "2.1.0", all)).toEqual([]);
});

it("tells nothing to a new user, and later about what came since", () => {
  expect(unreadNotes("1.8.0", false)).toEqual([]);
  expect(names(unreadNotes("1.9.0", true))).toEqual(["1.9.0"]);
  // Unread until it's opened.
  expect(names(unreadNotes("1.9.0", true))).toEqual(["1.9.0"]);
});

it("tells a user of a version before this feature", () => {
  expect(names(unreadNotes("1.9.0", true))).toEqual(["1.9.0"]);
});

it("is read once opened, and opens again from About", () => {
  localStorage.setItem("jotsy.whatsNewSeen", "1.0.0");
  app.unread = unreadNotes(__APP_VERSION__, true);
  expect(app.unread.length).toBeGreaterThan(0);
  app.openWhatsNew();
  expect(app.whatsNew?.[0].version).toBe(__APP_VERSION__);
  expect(app.unread).toEqual([]);
  expect(unreadNotes(__APP_VERSION__, true)).toEqual([]);
  app.whatsNew = null;
  app.openWhatsNew();
  expect(names(app.whatsNew ?? [])).toEqual([__APP_VERSION__]);
});

it("has notes for the running version", () => {
  const now = VERSIONS.find((v) => v.version === __APP_VERSION__);
  expect(now?.groups.every((g) => g.items.length)).toBe(true);
});
