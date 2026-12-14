// Images in notes. Every image lives in the vault's one `attachments` folder under a unique
// name, and a note links to it by that name alone: ![](20261210-143012-a1b2c3.png).
// A link never holds a folder, so moving or renaming a note can't break it.

import { api } from "./api";

let dir = "";
let loading: Promise<void> | null = null;

/** Fetches the attachments folder path once; needed before the first image URL. */
export function loadAttachments(): Promise<void> {
  loading ??= api.vaultInfo().then((v) => void (dir = v.attachments));
  return loading;
}

const pad = (n: number, w = 2) => String(n).padStart(w, "0");

/** "20261210-143012-a1b2c3": local time to the second plus a short random tail. */
export function newImageStem(now = new Date()): string {
  const rand = Array.from(crypto.getRandomValues(new Uint8Array(3)), (b) => b.toString(16).padStart(2, "0")).join("");
  return (
    `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-` +
    `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}-${rand}`
  );
}

const EXT_BY_TYPE: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/bmp": "bmp",
  "image/svg+xml": "svg",
};

/** Whether a pasted or dropped file is an image we can store. */
export const isStorableImage = (f: File) => f.type in EXT_BY_TYPE;

/** Saves a pasted or dropped image into the attachments folder; returns its new file name. */
export async function saveImage(file: Blob): Promise<string> {
  const name = `${newImageStem()}.${EXT_BY_TYPE[file.type] ?? "png"}`;
  return api.saveAttachment(name, new Uint8Array(await file.arrayBuffer()));
}

/** Markdown for an image link. Names with spaces or brackets go in <…> so they stay one link. */
export function imageMarkdown(name: string): string {
  return /[\s()<>]/.test(name) ? `![](<${name}>)` : `![](${name})`;
}

/** The attachment a link points to: its last path segment, URL-decoded. Null for web links. */
export function attachmentName(url: string): string | null {
  const u = url.trim().replace(/^<|>$/g, "");
  if (/^[a-z][a-z0-9+.-]*:/i.test(u)) return null;
  const last = u.slice(u.replace(/\\/g, "/").lastIndexOf("/") + 1);
  try {
    return decodeURIComponent(last);
  } catch {
    return last;
  }
}

/** What an <img> should load for a link's URL. */
export function imageSrc(url: string): string {
  const name = attachmentName(url);
  if (name === null) return url.trim().replace(/^<|>$/g, "");
  return api.attachmentUrl(dir, name);
}
