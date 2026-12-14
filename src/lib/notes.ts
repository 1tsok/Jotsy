// Platform-neutral note logic. No DOM, Tauri or CodeMirror imports here,
// so it can be reused on mobile.

/** The mark that flags a whole shot as done: `010` ✓ */
export const SHOT_DONE_MARK = "✓";

/** A shot header is a line holding only an inline-code number, e.g. `070`, optionally followed by ✓. */
const SHOT_RE = /^\s*`(\d{1,5})`(\s*✓)?\s*$/;

/** A done item is a line fully wrapped in ~~ ~~ (after an optional list marker). */
const DONE_RE = /^(\s*(?:[-*+]\s+)?)~~(.+)~~\s*$/;

export function isShotHeader(line: string): boolean {
  return SHOT_RE.test(line);
}

/** A shot header marked done: `010` ✓ */
export function isShotDone(line: string): boolean {
  return !!line.match(SHOT_RE)?.[2];
}

/** A checked task: "- [x] text". */
const TASK_DONE_RE = /^\s*[-*+]\s+\[[xX]\]/;

export function isDone(line: string): boolean {
  return DONE_RE.test(line) || TASK_DONE_RE.test(line) || line.trimEnd().endsWith(SHOT_DONE_MARK);
}

/** Structure-only lines: table rows, code/math fences, rules, callout headers. */
const STRUCTURE_RE = /^(\||```|~~~|\$\$|(-{3,}|\*{3,}|_{3,})$|>\s*\[!)/;

/**
 * Counts actionable lines: non-empty, not a shot header, not a heading.
 * Every line under a shot marked ✓ counts as done, up to the next shot or heading.
 */
export function progress(text: string): { done: number; total: number } {
  let done = 0;
  let total = 0;
  let shotDone = false;
  for (const line of text.split("\n")) {
    const t = line.trim();
    if (isShotHeader(line)) {
      shotDone = isShotDone(line);
      continue;
    }
    if (t.startsWith("#")) {
      shotDone = false;
      continue;
    }
    if (!t || STRUCTURE_RE.test(t)) continue;
    total++;
    if (shotDone || isDone(line)) done++;
  }
  return { done, total };
}
