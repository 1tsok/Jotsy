// How a file is stored on disk: its encoding, byte order mark and line endings. The editor
// always works on UTF-8 text with \n; the Rust side converts on read and save.

export type Eol = "lf" | "crlf" | "cr";

export interface FileFormat {
  /** WHATWG encoding name, e.g. "UTF-8", "windows-1251". */
  encoding: string;
  bom: boolean;
  eol: Eol;
}

export const EOL_LABELS: Record<Eol, string> = { crlf: "CRLF", lf: "LF", cr: "CR" };

/** The line endings offered in the menu; CR only shows for a file that already has it. */
export const EOL_CHOICES: { eol: Eol; label: string }[] = [
  { eol: "crlf", label: "Windows (CRLF)" },
  { eol: "lf", label: "Unix (LF)" },
];

/** The encodings offered in the menu. */
export const ENCODING_CHOICES: { encoding: string; bom: boolean }[] = [
  { encoding: "UTF-8", bom: false },
  { encoding: "UTF-8", bom: true },
  { encoding: "UTF-16LE", bom: true },
  { encoding: "windows-1251", bom: false },
];

/** The encodings Reopen with encoding offers: Unicode, then the old ones Cyrillic and Western text came in. */
export const REOPEN_CHOICES = ["UTF-8", "windows-1251", "IBM866", "KOI8-U", "KOI8-R", "windows-1252", "windows-1250"];

const NAMES: Record<string, string> = {
  "UTF-8": "UTF-8",
  "UTF-16LE": "UTF-16 LE",
  "UTF-16BE": "UTF-16 BE",
  IBM866: "CP866",
};

/** "UTF-8", "UTF-8 with BOM", "Windows-1251"… */
export function encodingLabel(encoding: string, bom: boolean): string {
  const name = NAMES[encoding] ?? encoding.replace(/^windows-/, "Windows-").replace(/^ISO-/i, "ISO-");
  return bom && encoding === "UTF-8" ? `${name} with BOM` : name;
}

/** The status bar's text, e.g. "UTF-8 · CRLF". */
export const formatLabel = (f: FileFormat) => `${encodingLabel(f.encoding, f.bom)} · ${EOL_LABELS[f.eol]}`;

export const sameEncoding = (a: { encoding: string; bom: boolean }, b: { encoding: string; bom: boolean }) =>
  a.encoding === b.encoding && (a.encoding !== "UTF-8" || a.bom === b.bom);
