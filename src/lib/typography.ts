// Fonts, sizes and line spacing of the editor, chosen in Settings → Appearance.
// They reach the editor as the CSS variables in theme.css; the interface keeps its own font.

export type NoteFont = "system" | "inter" | "literata";
export type CodeFont = "cascadia" | "jetbrains" | "consolas";
export type Spacing = "compact" | "normal" | "relaxed";

export interface Typography {
  noteFont: NoteFont;
  codeFont: CodeFont;
  spacing: Spacing;
  /** Sizes in px. */
  noteSize: number;
  codeSize: number;
}

export const DEFAULT_TYPOGRAPHY: Typography = {
  noteFont: "system",
  codeFont: "consolas",
  spacing: "normal",
  noteSize: 15,
  codeSize: 13.5,
};

export const MIN_SIZE = 10;
export const MAX_SIZE = 32;

const SYSTEM = '"Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif';
const CASCADIA = '"Cascadia Mono", "Cascadia Code", Consolas, monospace';

/** Inter, Literata and JetBrains Mono come with Jotsy (+layout.svelte); the others with Windows. */
export const NOTE_FONTS: { value: NoteFont; label: string; family: string }[] = [
  { value: "system", label: "System", family: SYSTEM },
  { value: "inter", label: "Inter", family: `"Inter Variable", ${SYSTEM}` },
  { value: "literata", label: "Literata", family: '"Literata Variable", Georgia, serif' },
];
export const CODE_FONTS: { value: CodeFont; label: string; family: string }[] = [
  { value: "cascadia", label: "Cascadia", family: CASCADIA },
  { value: "jetbrains", label: "JetBrains", family: `"JetBrains Mono Variable", ${CASCADIA}` },
  { value: "consolas", label: "Consolas", family: "Consolas, monospace" },
];
/** Line heights: code sits tighter than prose. */
export const SPACINGS: { value: Spacing; label: string; note: number; code: number }[] = [
  { value: "compact", label: "Compact", note: 1.45, code: 1.35 },
  { value: "normal", label: "Normal", note: 1.7, code: 1.5 },
  { value: "relaxed", label: "Relaxed", note: 1.95, code: 1.7 },
];

const KEY = "jotsy.typography";

const pick = <T>(options: { value: T }[], v: unknown, fallback: T): T =>
  options.find((o) => o.value === v)?.value ?? fallback;
const size = (v: unknown, fallback: number) =>
  typeof v === "number" && v >= MIN_SIZE && v <= MAX_SIZE ? v : fallback;

/** The saved choices; anything missing or unknown is the default. */
export function loadTypography(): Typography {
  const d = DEFAULT_TYPOGRAPHY;
  let s: Partial<Record<keyof Typography, unknown>> = {};
  try {
    s = JSON.parse(localStorage.getItem(KEY) ?? "{}") ?? {};
  } catch {}
  return {
    noteFont: pick(NOTE_FONTS, s.noteFont, d.noteFont),
    codeFont: pick(CODE_FONTS, s.codeFont, d.codeFont),
    spacing: pick(SPACINGS, s.spacing, d.spacing),
    noteSize: size(s.noteSize, d.noteSize),
    codeSize: size(s.codeSize, d.codeSize),
  };
}

export function saveTypography(t: Typography) {
  localStorage.setItem(KEY, JSON.stringify(t));
}

/** Calls `apply` when another Jotsy window changes the choices. */
export function onTypographyChanged(apply: (t: Typography) => void) {
  window.addEventListener("storage", (e) => {
    if (e.key === KEY || e.key === null) apply(loadTypography());
  });
}

/** One step larger or smaller, on whole pixels: 13.5 goes to 14 or 13. */
export function stepSize(px: number, step: 1 | -1): number {
  const next = step > 0 ? Math.floor(px) + 1 : Math.ceil(px) - 1;
  return Math.min(MAX_SIZE, Math.max(MIN_SIZE, next));
}

/** Puts the choices on the page. Their font files load as the text needs them. */
export function applyTypography(t: Typography) {
  const note = NOTE_FONTS.find((f) => f.value === t.noteFont)!.family;
  const code = CODE_FONTS.find((f) => f.value === t.codeFont)!.family;
  const spacing = SPACINGS.find((s) => s.value === t.spacing)!;
  const style = document.documentElement.style;
  style.setProperty("--font-text", note);
  style.setProperty("--font-mono", code);
  style.setProperty("--fs-text", `${t.noteSize}px`);
  style.setProperty("--fs-code", `${t.codeSize}px`);
  style.setProperty("--lh-text", String(spacing.note));
  style.setProperty("--lh-code", String(spacing.code));
}
