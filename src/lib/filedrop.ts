// Files dragged in from Explorer. Notes dropped anywhere on the window are copied into the vault and
// open in tabs; images
// dropped on a note are left to the editor, which stores them as attachments. Nothing else
// may reach the webview: by default it would leave Jotsy to show the dropped file.

import { api, type DropResult } from "./api";
import { isStorableImage } from "./attachments";

const isNoteFile = (f: File) => /\.(md|markdown|txt)$/i.test(f.name);

/** Whether a drag may hold notes. Until the drop only file types show, not names. */
const mayHaveNotes = (dt: DataTransfer) => [...dt.items].some((i) => !i.type || i.type.startsWith("text/"));

export interface FileDropHooks {
  /** False while files can't be opened, such as behind a dialog. */
  canDrop: () => boolean;
  /** Vault folder that notes dropped on `el` go to. */
  dirAt: (el: Element | null) => string;
  /** The folder dragged notes would go to right now; null when there are none over the window. */
  onTarget: (dir: string | null) => void;
  /** Opens the notes once they are in the vault. */
  open: (result: DropResult) => void;
  onError: (e: unknown) => void;
}

/** Handles file drops on the whole window; returns a function that stops it. */
export function watchFileDrops(hooks: FileDropHooks): () => void {
  // Drags that start inside Jotsy (tree rows, selected text) carry no files.
  const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes("Files");

  const onDragOver = (e: DragEvent) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    const ok = hooks.canDrop();
    e.dataTransfer!.dropEffect = ok ? "copy" : "none";
    hooks.onTarget(ok && mayHaveNotes(e.dataTransfer!) ? hooks.dirAt(e.target as Element) : null);
  };

  // Only when the pointer leaves the window, not on its way from one element to the next.
  const onDragLeave = (e: DragEvent) => {
    if (!e.relatedTarget) hooks.onTarget(null);
  };

  // Capture: before the editor, which would insert a text file's contents into the note.
  const onDropFirst = (e: DragEvent) => {
    if (!hasFiles(e)) return;
    hooks.onTarget(null);
    const files = [...e.dataTransfer!.files];
    const ok = hooks.canDrop();
    if (!ok || !files.some(isStorableImage)) e.preventDefault();
    const notes = files.filter(isNoteFile);
    if (ok && notes.length) api.droppedNotes(notes, hooks.dirAt(e.target as Element)).then(hooks.open).catch(hooks.onError);
  };

  // Whatever the editor didn't take, such as an image dropped on the sidebar.
  const onDropLast = (e: DragEvent) => {
    if (hasFiles(e)) e.preventDefault();
  };

  window.addEventListener("dragover", onDragOver);
  window.addEventListener("dragleave", onDragLeave);
  window.addEventListener("drop", onDropFirst, true);
  window.addEventListener("drop", onDropLast);
  return () => {
    window.removeEventListener("dragover", onDragOver);
    window.removeEventListener("dragleave", onDragLeave);
    window.removeEventListener("drop", onDropFirst, true);
    window.removeEventListener("drop", onDropLast);
  };
}
