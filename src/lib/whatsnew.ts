// What's new: the changes since the version the user last read about, from changelog.md.
// The changelog is part of the app, so it works offline and however Jotsy was updated.

import changelog from "./changelog.md?raw";
import { isNewer } from "./updates";

export interface VersionNotes {
  version: string;
  groups: { title: string; items: string[] }[];
}

/** The changelog's versions, in its order (newest first). */
export function parseChangelog(text: string): VersionNotes[] {
  const out: VersionNotes[] = [];
  for (const line of text.replace(/<!--[\s\S]*?-->/g, "").split(/\r?\n/)) {
    const [, mark, rest] = /^(##|###|-)\s+(.+?)\s*$/.exec(line) ?? [];
    if (mark === "##") out.push({ version: rest, groups: [] });
    else if (mark === "###") out.at(-1)?.groups.push({ title: rest, items: [] });
    else if (mark === "-") out.at(-1)?.groups.at(-1)?.items.push(rest);
  }
  return out;
}

export const VERSIONS = parseChangelog(changelog);

/** Versions newer than `since`, up to `now`. */
export const notesSince = (since: string, now: string, all = VERSIONS): VersionNotes[] =>
  all.filter((v) => isNewer(v.version, since) && !isNewer(v.version, now));

const SEEN_KEY = "jotsy.whatsNewSeen";
/** The last version that didn't remember what the user has read. */
const BEFORE = "1.8.0";

/** At start: what to tell about. `used`: Jotsy ran here before; a new user isn't told about changes. */
export function unreadNotes(now: string, used: boolean): VersionNotes[] {
  const seen = localStorage.getItem(SEEN_KEY) ?? (used ? BEFORE : now);
  const notes = notesSince(seen, now);
  if (!notes.length) markNotesRead(now);
  return notes;
}

export const markNotesRead = (now: string) => localStorage.setItem(SEEN_KEY, now);
