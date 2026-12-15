// Files dragged in from Explorer. Notes dropped anywhere on the window open in tabs; images
// dropped on a note are left to the editor, which stores them as attachments. Nothing else
// may reach the webview: by default it would leave Jotsy to show the dropped file.

import { api } from "./api";
import { isStorableImage } from "./attachments";

const isNoteFile = (f: File) => /\.(md|markdown|txt)$/i.test(f.name);

export interface FileDropHooks {
  /** False while files can't be opened, such as behind a dialog. */
  canDrop: () => boolean;
  /** Opens dropped notes, given their path ids. */
  open: (paths: string[]) => void;
  onError: (e: unknown) => void;
}

/** Handles file drops on the whole window; returns a function that stops it. */
export function watchFileDrops(hooks: FileDropHooks): () => void {
  // Drags that start inside Jotsy (tree rows, selected text) carry no files.
  const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes("Files");

  const onDragOver = (e: DragEvent) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    e.dataTransfer!.dropEffect = hooks.canDrop() ? "copy" : "none";
  };

  // Capture: before the editor, which would insert a text file's contents into the note.
  const onDropFirst = (e: DragEvent) => {
    if (!hasFiles(e)) return;
    const files = [...e.dataTransfer!.files];
    const ok = hooks.canDrop();
    if (!ok || !files.some(isStorableImage)) e.preventDefault();
    const notes = files.filter(isNoteFile);
    if (ok && notes.length) api.droppedNotes(notes).then(hooks.open).catch(hooks.onError);
  };

  // Whatever the editor didn't take, such as an image dropped on the sidebar.
  const onDropLast = (e: DragEvent) => {
    if (hasFiles(e)) e.preventDefault();
  };

  window.addEventListener("dragover", onDragOver);
  window.addEventListener("drop", onDropFirst, true);
  window.addEventListener("drop", onDropLast);
  return () => {
    window.removeEventListener("dragover", onDragOver);
    window.removeEventListener("drop", onDropFirst, true);
    window.removeEventListener("drop", onDropLast);
  };
}
