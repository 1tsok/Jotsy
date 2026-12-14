// Highlight colors. A colored highlight keeps a color dot right after the opening marks:
// "==🟣text==". Plain "==text==" is the default (yellow) highlight. In other apps the dot
// still shows the intended color.

export type HighlightColor = "red" | "orange" | "yellow" | "green" | "blue" | "purple";

export const HIGHLIGHT_COLORS: { key: HighlightColor; label: string; dot: string }[] = [
  { key: "red", label: "Red", dot: "🔴" },
  { key: "orange", label: "Orange", dot: "🟠" },
  { key: "yellow", label: "Yellow", dot: "🟡" },
  { key: "green", label: "Green", dot: "🟢" },
  { key: "blue", label: "Blue", dot: "🔵" },
  { key: "purple", label: "Purple", dot: "🟣" },
];

/** The color whose dot starts `text`, if any. */
export function colorDot(text: string): { key: HighlightColor; dot: string } | null {
  return HIGHLIGHT_COLORS.find((c) => text.startsWith(c.dot)) ?? null;
}

export function dotOf(key: HighlightColor | null): string {
  return key ? HIGHLIGHT_COLORS.find((c) => c.key === key)!.dot : "";
}
