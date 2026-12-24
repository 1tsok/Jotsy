// Thin typed wrapper over the Rust vault commands.
// Paths are vault-relative with forward slashes, or "ext:<absolute path>"
// for files opened from outside the vault.

import { invoke, convertFileSrc } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { fileLanguage } from "./codelang";
import { mockApi } from "./mock";
import { check } from "@tauri-apps/plugin-updater";
import type { UpdateHandle } from "./updates";
import type { FileFormat } from "./fileformat";
import type { ConfigFile } from "./editorconfig";

export interface Entry {
  name: string;
  path: string;
  is_dir: boolean;
  children: Entry[];
}

export interface SearchHit {
  path: string;
  line: number;
  text: string;
}

/** What came of a drop: the notes to open, and why any of the files couldn't be copied. */
export interface DropResult {
  paths: string[];
  error?: string;
}

/** True inside the Tauri app; false in a plain browser preview. */
export const isTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

/** WebView2's side of the page, which can hand the app dropped files along with a message. */
interface WebViewHost extends EventTarget {
  postMessageWithAdditionalObjects(message: string, objects: ArrayLike<File>): void;
}

let lastDrop = 0;

/**
 * Copies notes dropped on the window into vault folder `dir` ("" is the root); one already in
 * the vault stays where it is. A page can't see where a file lives, so the files themselves go
 * to the app, which can (src-tauri/src/filedrop.rs).
 */
function droppedNotes(files: File[], dir: string): Promise<DropResult> {
  const host = (window as unknown as { chrome: { webview: WebViewHost } }).chrome.webview;
  const id = ++lastDrop;
  return new Promise((resolve, reject) => {
    const onReply = (e: Event) => {
      const reply = (e as MessageEvent).data;
      if (reply?.droppedFiles !== id) return;
      host.removeEventListener("message", onReply);
      resolve(reply);
    };
    host.addEventListener("message", onReply);
    try {
      host.postMessageWithAdditionalObjects(JSON.stringify({ droppedFiles: id, dir }), files);
    } catch (e) {
      host.removeEventListener("message", onReply);
      reject(e);
    }
  });
}

async function readFile(path: string): Promise<{ text: string; size: number }> {
  const bytes = await invoke<ArrayBuffer>("read_note", { path });
  const [size, length, id] = [0, 8, 16].map((at) => Number(new DataView(bytes).getBigUint64(at, true)));
  const decoder = new TextDecoder("utf-8", { ignoreBOM: true });
  const parts = [decoder.decode(new Uint8Array(bytes, 24), { stream: true })];
  // A big file comes in pieces, so the window can answer in between.
  for (let at = bytes.byteLength - 24; at < length; ) {
    const piece = await invoke<ArrayBuffer>("read_more", { id, at });
    if (!piece.byteLength) throw new Error("The file couldn't be read. Try again.");
    parts.push(decoder.decode(piece, { stream: true }));
    at += piece.byteLength;
  }
  return { text: parts.join("") + decoder.decode(), size };
}

const tauriApi = {
  vaultInfo: () => invoke<{ root: string; attachments: string }>("vault_info"),
  listTree: () => invoke<Entry[]>("list_tree"),
  readNote: async (path: string) => (await readFile(path)).text,
  /** A file's text, and its size on disk in bytes. */
  readFile,
  /** What was added to a file since it was `from` bytes long and its text ended with `tail`; null when only reading all of it can tell. */
  readAppended: (path: string, from: number, tail: string) => invoke<{ text: string; size: number } | null>("read_appended", { path, from, tail }),
  writeNote: (path: string, content: string) => invoke<void>("write_note", { path, content }),
  fileFormat: (path: string) => invoke<FileFormat>("file_format", { path }),
  /** Saves `content` stored as `format` from now on; fails, changing nothing, if the text doesn't fit it. */
  setFileFormat: (path: string, content: string, format: FileFormat) =>
    invoke<void>("set_file_format", { path, content, format }),
  /** How the file reads in each encoding; `sample` is null where it isn't text in it. */
  previewEncodings: (path: string, encodings: string[]) =>
    invoke<{ encoding: string; sample: string | null }[]>("preview_encodings", { path, encodings }),
  /** The .editorconfig files above a code file, nearest first. */
  editorConfigFiles: (path: string) => invoke<ConfigFile[]>("editorconfig_files", { path }),
  /** Keeps a code file's unsaved edits for the next start; null forgets them. */
  keepUnsaved: (path: string, text: string | null) => invoke<void>("keep_unsaved", { path, text }),
  /** The unsaved edits kept from the last run. */
  unsavedFiles: () => invoke<{ path: string; text: string }[]>("unsaved_files"),
  /** Reads the file again as `encoding`, which it keeps for saving. The file isn't changed. */
  reopenWithEncoding: (path: string, encoding: string) => invoke<string>("reopen_with_encoding", { path, encoding }),
  createNote: (dir: string) => invoke<string>("create_note", { dir }),
  createFolder: (dir: string) => invoke<string>("create_folder", { dir }),
  renameEntry: (path: string, newName: string) => invoke<string>("rename_entry", { path, newName }),
  copyEntry: (path: string) => invoke<string>("copy_entry", { path }),
  moveEntry: (path: string, destDir: string) => invoke<string>("move_entry", { path, destDir }),
  deleteEntry: (path: string) => invoke<void>("delete_entry", { path }),
  absolutePath: (path: string) => invoke<string>("absolute_path", { path }),
  revealInExplorer: (path: string) => invoke<void>("reveal_in_explorer", { path }),
  pickOpenFile: () => invoke<string | null>("pick_open_file"),
  droppedNotes,
  pickSavePath: (suggested: string) => invoke<string | null>("pick_save_path", { suggested }),
  /** Writes an outside note's text into the vault root; returns the new note's path. */
  copyToVault: (path: string, content: string) => invoke<string>("copy_to_vault", { path, content }),
  /** Of the outside files from earlier sessions, only these may be reopened next time. */
  keepOutside: (paths: string[]) => invoke<void>("keep_outside", { paths }),
  /** Files opened with Jotsy from Explorer since the last call. */
  takeLaunched: () => invoke<string[]>("take_launched"),
  /** Calls `run` when there are more of them. */
  onLaunched: (run: () => void) => listen("files-launched", run),
  searchNotes: (query: string) => invoke<SearchHit[]>("search_notes", { query }),
  saveAttachment: (name: string, bytes: Uint8Array) => invoke<string>("save_attachment", bytes, { headers: { name } }),
  pickImage: (stem: string) => invoke<string | null>("pick_image", { stem }),
  copyImage: (name: string) => invoke<void>("copy_image", { name }),
  clipboardHasImage: () => invoke<boolean>("clipboard_has_image"),
  pasteClipboardImage: (name: string) => invoke<string>("paste_clipboard_image", { name }),
  revealAttachment: (name: string) => invoke<void>("reveal_attachment", { name }),
  unusedAttachments: () => invoke<string[]>("unused_attachments"),
  trashAttachments: (names: string[]) => invoke<void>("trash_attachments", { names }),
  /** Opens a web link in the default browser. */
  openUrl: (url: string) => invoke<void>("open_url", { url }),
  /** Outside files opened lately that still exist, newest first (absolute paths). */
  recentFiles: () => invoke<string[]>("recent_files"),
  /** Opens a file from the recent list; returns its id. */
  openRecent: (path: string) => invoke<string>("open_recent", { path }),
  clearRecent: () => invoke<void>("clear_recent"),
  /** A file's size and write time, to tell cheaply that it changed; "" when it's gone. */
  fileStamp: (path: string) => invoke<string>("file_stamp", { path }),
  /** Windows' Default apps page for Jotsy. */
  openDefaultApps: () => invoke<void>("open_default_apps"),
  /** A newer, signed release from latest.json on GitHub; null when Jotsy is up to date. Throws offline. */
  checkUpdate,
  /** URL the webview loads an attachment from, given the folder from vaultInfo. */
  attachmentUrl: (dir: string, name: string) => convertFileSrc(`${dir}\\${name}`),
};

export const api: typeof tauriApi = isTauri ? tauriApi : mockApi;

// ---------- Clipboard ----------

export async function copyText(text: string) {
  if (isTauri) {
    const { writeText } = await import("@tauri-apps/plugin-clipboard-manager");
    await writeText(text);
  } else {
    await navigator.clipboard.writeText(text);
  }
}

export async function readClipboard(): Promise<string> {
  if (isTauri) {
    const { readText } = await import("@tauri-apps/plugin-clipboard-manager");
    return (await readText()) ?? "";
  }
  return navigator.clipboard.readText();
}

/** What Paste would get: the clipboard's text, and whether it holds an image instead. */
export interface ClipboardContents {
  /** "" when there is no text; null when it can't be told (a browser that won't let us read). */
  text: string | null;
  image: boolean;
}

export async function clipboardContents(): Promise<ClipboardContents> {
  let text: string | null;
  try {
    text = await readClipboard();
  } catch {
    // The Tauri plugin fails when the clipboard is empty or holds no text (an image, say).
    text = isTauri ? "" : null;
  }
  const image = text === "" && isTauri ? await api.clipboardHasImage().catch(() => false) : false;
  return { text, image };
}

// ---------- Path helpers ----------

export const isExternal = (path: string) => path.startsWith("ext:");

/** Last path segment, for both vault and external paths. */
export function baseName(path: string): string {
  const p = path.replace(/^ext:/, "").replace(/\\/g, "/");
  return p.slice(p.lastIndexOf("/") + 1);
}

/** "Cupidus/Layout/Notes.md" -> "Cupidus/Layout" ("" for root files; "" for external files). */
export function parentDir(path: string): string {
  if (isExternal(path)) return "";
  const i = path.lastIndexOf("/");
  return i < 0 ? "" : path.slice(0, i);
}

const NOTE_RE = /\.(md|markdown|txt)$/i;
const MARKDOWN_RE = /\.(md|markdown)$/i;

/** Whether a file is a note in the vault's sense: listed, named without its extension. */
export const isNoteFile = (path: string) => NOTE_RE.test(path);

/**
 * Whether a file is shown as formatted Markdown; anything else, .txt included, opens as text
 * with code-editor tools, so every character shows as written.
 */
export const isMarkdownFile = (path: string) => MARKDOWN_RE.test(path);

/** "Cupidus/Layout/Notes.md" -> "Notes"; a .txt file keeps its extension, as code files do. */
export function displayName(path: string): string {
  return baseName(path).replace(MARKDOWN_RE, "");
}

/** Folder parts shown in the breadcrumb row. */
export function crumbParts(path: string): string[] {
  if (isExternal(path)) {
    const parts = path.slice(4).replace(/\\/g, "/").split("/");
    return parts.slice(Math.max(0, parts.length - 3), -1);
  }
  return path.split("/").slice(0, -1);
}

export function fileKind(path: string): string {
  if (isMarkdownFile(path)) return "Markdown";
  return fileLanguage(baseName(path))?.name ?? "Plain text";
}

async function checkUpdate(): Promise<UpdateHandle | null> {
  const update = await check();
  if (!update) return null;
  return {
    version: update.version,
    notes: update.body ?? "",
    async download(progress) {
      let done = 0;
      let total: number | undefined;
      await update.download((e) => {
        if (e.event === "Started") total = e.data.contentLength;
        else if (e.event === "Progress") progress((done += e.data.chunkLength), total);
      });
    },
    install: (restart) => update.install({ restartAfterInstall: restart }),
  };
}
