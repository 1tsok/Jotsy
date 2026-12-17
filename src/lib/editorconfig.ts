// .editorconfig support (https://spec.editorconfig.org): which rules a code file gets from
// the .editorconfig files in its folder and the folders above it.

import type { Eol } from "./fileformat";

/** One .editorconfig file, as the backend finds it. */
export interface ConfigFile {
  /** Its id, to open it in Jotsy. */
  id: string;
  /** The code file's path from this config's folder, with forward slashes. */
  rel: string;
  text: string;
}

/** What .editorconfig files say about one code file. Anything they don't set is missing. */
export interface EditorRules {
  /** Tabs or spaces, and how wide a level (or a tab) is. */
  indent: { tabs?: boolean; size?: number };
  eol?: Eol;
  charset?: { encoding: string; bom: boolean };
  trim?: boolean;
  finalNewline?: boolean;
  /** The config files that set any of it, nearest first. */
  sources: string[];
}

type Section = { glob: string; props: Map<string, string> };

/** Sections and their properties. Keys, and values of the properties used here, are lowercase. */
export function parse(text: string): Section[] {
  const sections: Section[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#") || line.startsWith(";")) continue;
    const head = /^\[(.*)\]$/.exec(line);
    if (head) {
      sections.push({ glob: head[1], props: new Map() });
      continue;
    }
    const eq = line.indexOf("=");
    // Properties before the first section (root) aren't per-file rules.
    if (eq < 0 || !sections.length) continue;
    sections.at(-1)!.props.set(line.slice(0, eq).trim().toLowerCase(), line.slice(eq + 1).trim().toLowerCase());
  }
  return sections;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");

/**
 * A section's glob as a regular expression over the path from the config's folder. A glob
 * without a slash matches the file name in any folder below.
 */
export function globToRegExp(glob: string): { re: RegExp; ranges: [number, number][] } {
  const ranges: [number, number][] = [];
  let i = 0;
  // Braces nest: {a,{b,c}}. A brace with no comma (or a number range) is just text.
  const convert = (stop: string): string => {
    let out = "";
    while (i < glob.length) {
      const c = glob[i];
      if (stop.includes(c)) return out;
      i++;
      if (c === "\\" && i < glob.length) out += escape(glob[i++]);
      else if (c === "*") {
        if (glob[i] === "*") {
          i++;
          // "a/**/b" also matches "a/b", and "**/b" a b at the top.
          if (glob[i] === "/" && (out === "" || out.endsWith("/"))) {
            i++;
            out += "(?:.*/)?";
          } else out += ".*";
        } else out += "[^/]*";
      } else if (c === "?") out += "[^/]";
      else if (c === "[") {
        const end = glob.indexOf("]", i);
        if (end < 0) out += "\\[";
        else {
          let set = glob.slice(i, end);
          i = end + 1;
          if (set.startsWith("!")) set = "^" + set.slice(1);
          out += `[${set.replace(/\\/g, "\\\\")}]`;
        }
      } else if (c === "{") {
        const close = matchingBrace(glob, i - 1);
        const inner = close < 0 ? null : glob.slice(i, close);
        const range = inner && /^([+-]?\d+)\.\.([+-]?\d+)$/.exec(inner);
        if (range) {
          ranges.push([Number(range[1]), Number(range[2])]);
          out += "([+-]?\\d+)";
          i = close + 1;
        } else if (inner !== null && hasTopComma(inner)) {
          const alts: string[] = [];
          for (;;) {
            alts.push(convert(",}"));
            if (glob[i++] === "}") break;
          }
          out += `(?:${alts.join("|")})`;
        } else out += "\\{";
      } else out += escape(c);
    }
    return out;
  };
  const anchored = glob.includes("/");
  if (glob.startsWith("/")) i = 1;
  const body = convert("");
  return { re: new RegExp(`^${anchored ? "" : "(?:.*/)?"}${body}$`), ranges };
}

function matchingBrace(s: string, open: number): number {
  let depth = 0;
  for (let j = open; j < s.length; j++) {
    if (s[j] === "\\") j++;
    else if (s[j] === "{") depth++;
    else if (s[j] === "}" && --depth === 0) return j;
  }
  return -1;
}

function hasTopComma(s: string): boolean {
  let depth = 0;
  for (let j = 0; j < s.length; j++) {
    if (s[j] === "\\") j++;
    else if (s[j] === "{") depth++;
    else if (s[j] === "}") depth--;
    else if (s[j] === "," && depth === 0) return true;
  }
  return false;
}

export function matches(glob: string, rel: string): boolean {
  const { re, ranges } = globToRegExp(glob);
  const m = re.exec(rel);
  if (!m) return false;
  // Number ranges are the only groups that capture, in order.
  return ranges.every(([a, b], k) => {
    const n = Number(m[k + 1]);
    return n >= Math.min(a, b) && n <= Math.max(a, b);
  });
}

const CHARSETS: Record<string, { encoding: string; bom: boolean }> = {
  "utf-8": { encoding: "UTF-8", bom: false },
  "utf-8-bom": { encoding: "UTF-8", bom: true },
  "utf-16le": { encoding: "UTF-16LE", bom: true },
  "utf-16be": { encoding: "UTF-16BE", bom: true },
  latin1: { encoding: "windows-1252", bom: false },
};

const count = (v: string | undefined) => (v && /^\d+$/.test(v) && Number(v) > 0 ? Number(v) : undefined);
const flag = (v: string | undefined) => (v === "true" ? true : v === "false" ? false : undefined);

/** The rules for a file from its config files (nearest first): nearer files and later sections win. */
export function rulesFor(files: ConfigFile[]): EditorRules {
  const props = new Map<string, string>();
  const sources: string[] = [];
  for (const file of [...files].reverse()) {
    let used = false;
    for (const s of parse(file.text)) {
      if (!matches(s.glob, file.rel)) continue;
      for (const [k, v] of s.props) props.set(k, v);
      used ||= s.props.size > 0;
    }
    if (used) sources.unshift(file.id);
  }
  // "unset" takes a property back to the editor's own choice.
  for (const [k, v] of props) if (v === "unset") props.delete(k);

  const style = props.get("indent_style");
  const tabs = style === "tab" ? true : style === "space" ? false : undefined;
  const indentSize = props.get("indent_size");
  const tabWidth = count(props.get("tab_width")) ?? count(indentSize);
  const size = tabs ? tabWidth : indentSize === "tab" ? tabWidth : count(indentSize);
  const eol = props.get("end_of_line");
  return {
    indent: { tabs, size },
    eol: eol === "lf" || eol === "crlf" || eol === "cr" ? eol : undefined,
    charset: CHARSETS[props.get("charset") ?? ""],
    trim: flag(props.get("trim_trailing_whitespace")),
    finalNewline: flag(props.get("insert_final_newline")),
    sources,
  };
}
