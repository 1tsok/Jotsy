// In-memory vault used when the UI runs in a plain browser (design preview, tests).
// Mirrors the Rust commands closely enough to exercise the whole interface.

import type { DropResult, Entry, SearchHit } from "./api";
import type { UpdateHandle } from "./updates";
import type { FileFormat } from "./fileformat";

const files = new Map<string, string>([
  ["Cupidus/Layout/Notes.md", "`030`\n~~Cupidus lower and back by 50%~~\n~~Crystal further left~~\n\n`050`\nIdle on Allure\nShe levitates\n\n`060`\nDim the body\nStart move A\n"],
  ["Cupidus/Previz/Blocking.md", "`010`\nCamera flies through the arch\n"],
  ["Conan/Ideas.md", "Rework the intro\n"],
  ["Sachi/Notes.md", "`020`\n~~Hold longer on the reveal~~\n"],
  [
    "Welcome.md",
    "# Welcome to Jotsy\n\nA **bold** idea, an *italic* one and ==a highlight==.\n\n- [x] Checked task\n- [ ] Open task\n\tA detail line\n\tAnother detail\n- [ ] Third task\n\n> [!warning] Check the lighting\n> Contents\n\n`010`\n~~Done already~~\n\nEnd.\n",
  ],
]);
/** What Open file… "picks" in the browser preview. */
const OUTSIDE = "ext:C:\\Users\\you\\Documents\\Work\\Report.md";
files.set(OUTSIDE, "# Report\n\nA note outside the vault.\n");
const isOutside = (path: string) => path.startsWith("ext:");

const dirs = new Set<string>(["Cupidus", "Cupidus/Layout", "Cupidus/Previz", "Conan", "Grand Oak", "Sachi", "Vallaryn"]);

function tree(prefix: string): Entry[] {
  const out: Entry[] = [];
  const depth = prefix ? prefix.split("/").length : 0;
  for (const d of dirs) {
    const parts = d.split("/");
    if (parts.length === depth + 1 && d.startsWith(prefix ? prefix + "/" : "")) {
      out.push({ name: parts[depth], path: d, is_dir: true, children: tree(d) });
    }
  }
  for (const f of files.keys()) {
    if (isOutside(f)) continue;
    const parts = f.split("/");
    if (parts.length === depth + 1 && f.startsWith(prefix ? prefix + "/" : "")) {
      out.push({ name: parts[depth], path: f, is_dir: false, children: [] });
    }
  }
  return out;
}

function unique(make: (n: number) => string, exists: (p: string) => boolean) {
  let n = 1;
  while (exists(make(n))) n++;
  return make(n);
}

const join = (dir: string, name: string) => (dir ? `${dir}/${name}` : name);

/** How files are "stored", for the status bar's format menu. */
const formats = new Map<string, FileFormat>();

/** Pasted images, as object URLs, by file name. */
const images = new Map<string, string>();

const UNSAVED_KEY = "jotsy.mock.unsaved";

export const mockApi = {
  vaultInfo: async () => ({ root: "(browser preview — in-memory vault)", attachments: "" }),
  saveAttachment: async (name: string, bytes: Uint8Array) => {
    const type = name.endsWith(".svg") ? "image/svg+xml" : `image/${name.slice(name.lastIndexOf(".") + 1)}`;
    images.set(name, URL.createObjectURL(new Blob([bytes as BlobPart], { type })));
    return name;
  },
  pickImage: async (_stem: string) => null as string | null,
  copyImage: async (_name: string) => {},
  clipboardHasImage: async () => false,
  pasteClipboardImage: async (_name: string): Promise<string> => {
    throw new Error("No clipboard images in the browser preview.");
  },
  revealAttachment: async (_name: string) => {},
  openUrl: async (url: string) => void window.open(url, "_blank", "noopener"),
  openDefaultApps: async () => {},
  recentFiles: async () => [] as string[],
  openRecent: async (path: string) => path,
  clearRecent: async () => {},
  fileStamp: async (path: string) => {
    const text = files.get(path);
    let h = 0;
    for (let i = 0; i < (text ?? "").length; i++) h = (h * 31 + text!.charCodeAt(i)) | 0;
    return text === undefined ? "" : `${text.length}:${h}`;
  },
  checkUpdate: async () => null as UpdateHandle | null,
  unusedAttachments: async () => {
    const text = [...files.values()].join("\n");
    return [...images.keys()].filter((n) => !text.includes(n));
  },
  trashAttachments: async (names: string[]) => names.forEach((n) => images.delete(n)),
  attachmentUrl: (_dir: string, name: string) => images.get(name) ?? `/${name}`,
  listTree: async () => tree(""),
  readNote: async (path: string) => files.get(path) ?? "",
  readFile: async (path: string) => ({ text: files.get(path) ?? "", size: (files.get(path) ?? "").length }),
  readAppended: async (path: string, from: number, tail: string) => {
    const text = files.get(path) ?? "";
    return text.length >= from && text.slice(0, from).endsWith(tail) ? { text: text.slice(from), size: text.length } : null;
  },
  writeNote: async (path: string, content: string) => void files.set(path, content),
  fileFormat: async (path: string): Promise<FileFormat> => formats.get(path) ?? { encoding: "UTF-8", bom: false, eol: "crlf" },
  editorConfigFiles: async (path: string) => {
    const found: { id: string; rel: string; text: string }[] = [];
    if (path.startsWith("ext:")) return found;
    const parts = path.split("/");
    for (let n = parts.length - 1; n >= 0; n--) {
      const dir = parts.slice(0, n).join("/");
      const id = dir ? `${dir}/.editorconfig` : ".editorconfig";
      const text = files.get(id);
      if (text === undefined) continue;
      found.push({ id, rel: parts.slice(n).join("/"), text });
      if (/^\s*root\s*=\s*true\s*$/im.test(text.split("[")[0])) break;
    }
    return found;
  },
  // Kept in localStorage, so a reload of the preview brings unsaved edits back.
  keepUnsaved: async (path: string, text: string | null) => {
    const all = JSON.parse(localStorage.getItem(UNSAVED_KEY) ?? "{}") as Record<string, string>;
    if (text === null) delete all[path];
    else all[path] = text;
    localStorage.setItem(UNSAVED_KEY, JSON.stringify(all));
  },
  unsavedFiles: async () =>
    Object.entries(JSON.parse(localStorage.getItem(UNSAVED_KEY) ?? "{}") as Record<string, string>).map(([path, text]) => ({ path, text })),
  // The preview has no bytes: every encoding reads the text as it is, except UTF-16.
  previewEncodings: async (path: string, encodings: string[]) =>
    encodings.map((encoding) => ({
      encoding,
      sample: encoding.startsWith("UTF-16") ? null : ((files.get(path) ?? "").split("\n").find((l) => l.trim()) ?? "").trim().slice(0, 40),
    })),
  reopenWithEncoding: async (path: string, encoding: string) => {
    const now = formats.get(path) ?? { encoding: "UTF-8", bom: false, eol: "crlf" as const };
    formats.set(path, { ...now, encoding, bom: false });
    return files.get(path) ?? "";
  },
  setFileFormat: async (path: string, content: string, format: FileFormat) => {
    // Like windows-1251, the preview's stand-in for a legacy encoding has no arrows.
    if (format.encoding !== "UTF-8" && !format.encoding.startsWith("UTF-16") && /[^\u0000-\u04ff]/.test(content)) {
      throw new Error(`Can't switch to ${format.encoding}: the text has characters it lacks.`);
    }
    files.set(path, content);
    formats.set(path, format);
  },
  createNote: async (dir: string) => {
    const p = unique((n) => join(dir, n === 1 ? "Untitled.md" : `Untitled ${n}.md`), (p) => files.has(p));
    files.set(p, "");
    return p;
  },
  createFolder: async (dir: string) => {
    const p = unique((n) => join(dir, n === 1 ? "New folder" : `New folder ${n}`), (p) => dirs.has(p));
    dirs.add(p);
    return p;
  },
  renameEntry: async (path: string, newName: string) => {
    const parent = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
    if (files.has(path)) {
      const ext = path.match(/\.[^./]+$/)?.[0] ?? "";
      const to = join(parent, /\.(md|markdown|txt|json|py)$/i.test(newName) ? newName : newName + ext);
      files.set(to, files.get(path)!);
      files.delete(path);
      return to;
    }
    const to = join(parent, newName);
    for (const d of [...dirs]) if (d === path || d.startsWith(path + "/")) { dirs.delete(d); dirs.add(to + d.slice(path.length)); }
    for (const [f, c] of [...files]) if (f.startsWith(path + "/")) { files.delete(f); files.set(to + f.slice(path.length), c); }
    return to;
  },
  copyEntry: async (path: string) => {
    const ext = path.match(/\.[^./]+$/)?.[0] ?? "";
    const stem = path.slice(0, path.length - ext.length);
    const p = unique((n) => `${stem} ${n + 1}${ext}`, (p) => files.has(p) || dirs.has(p));
    if (files.has(path)) files.set(p, files.get(path)!);
    else dirs.add(p);
    return p;
  },
  moveEntry: async (path: string, destDir: string) => {
    const name = path.slice(path.lastIndexOf("/") + 1);
    const to = join(destDir, name);
    if (files.has(path)) {
      files.set(to, files.get(path)!);
      files.delete(path);
    } else {
      for (const d of [...dirs]) if (d === path || d.startsWith(path + "/")) { dirs.delete(d); dirs.add(to + d.slice(path.length)); }
      for (const [f, c] of [...files]) if (f.startsWith(path + "/")) { files.delete(f); files.set(to + f.slice(path.length), c); }
    }
    return to;
  },
  absolutePath: async (path: string) => `C:\\Users\\you\\Documents\\Jotsy\\${path.replace(/\//g, "\\")}`,
  revealInExplorer: async (_path: string) => {},
  pickOpenFile: async () => OUTSIDE as string | null,
  copyToVault: async (path: string, content: string) => {
    const name = path.slice(path.lastIndexOf("\\") + 1);
    const ext = name.match(/\.[^.]+$/)?.[0] ?? "";
    const stem = name.slice(0, name.length - ext.length);
    const p = unique((n) => (n === 1 ? name : `${stem} ${n}${ext}`), (p) => files.has(p));
    files.set(p, content);
    return p;
  },
  keepOutside: async (_paths: string[]) => {},
  takeLaunched: async () => [] as string[],
  onLaunched: async (_run: () => void) => () => {},
  droppedNotes: async (dropped: File[], dir: string): Promise<DropResult> => {
    const paths: string[] = [];
    for (const f of dropped) {
      const ext = f.name.match(/\.[^.]+$/)?.[0] ?? "";
      const stem = f.name.slice(0, f.name.length - ext.length);
      const path = unique((n) => join(dir, n === 1 ? f.name : `${stem} ${n}${ext}`), (p) => files.has(p));
      files.set(path, await f.text());
      paths.push(path);
    }
    return { paths };
  },
  pickSavePath: async (_suggested: string) => null as string | null,
  deleteEntry: async (path: string) => {
    files.delete(path);
    for (const d of [...dirs]) if (d === path || d.startsWith(path + "/")) dirs.delete(d);
    for (const f of [...files.keys()]) if (f.startsWith(path + "/")) files.delete(f);
  },
  searchNotes: async (query: string): Promise<SearchHit[]> => {
    const q = query.toLowerCase();
    const hits: SearchHit[] = [];
    for (const [path, text] of files) {
      if (isOutside(path)) continue;
      text.split("\n").forEach((line, i) => {
        if (line.toLowerCase().includes(q)) hits.push({ path, line: i + 1, text: line.trim() });
      });
    }
    return hits;
  },
};
