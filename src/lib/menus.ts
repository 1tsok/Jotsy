// Builders for the right-click menus: sidebar (empty area, file, folder) and editor.

import type { EditorView } from "@codemirror/view";
import { EditorSelection } from "@codemirror/state";
import { selectAll } from "@codemirror/commands";
import {
  Check,
  Clapperboard,
  SquarePen,
  FolderPlus,
  SquarePlus,
  Columns2,
  AppWindow,
  Copy,
  FolderInput,
  GitMerge,
  Clipboard,
  FolderOpen,
  Pencil,
  Trash,
  Search,
  Brush,
  Pilcrow,
  Type,
  ListPlus,
  Scissors,
  ClipboardPaste,
  ClipboardType,
  SquareDashedMousePointer,
  LetterB,
  Italic,
  Strikethrough,
  Highlighter,
  Code,
  MessageSquare,
  Eraser,
  List,
  ListOrdered,
  ListTodo,
  Heading1,
  Heading2,
  Heading3,
  Heading4,
  Heading5,
  Heading6,
  TextQuote,
  Info,
  SquareCode,
  Minus,
  ImagePlus,
  Maximize2,
  Scaling,
  ExternalLink,
  Link2,
  Unlink,
  Flame,
  CircleCheck,
  CircleQuestionMark,
  TriangleExclamationPoint,
  Zap,
  Quote,
} from "@lucide/svelte";
import { app } from "./app.svelte";
import { api, isTauri, readClipboard, copyText, type ClipboardContents } from "./api";
import { newImageStem } from "./attachments";
import { HIGHLIGHT_COLORS } from "./highlights";
import { linkAt, linkMarkdown, siteName } from "./links";
import {
  wrapWith,
  clearFormatting,
  setParagraph,
  setHighlight,
  highlightAt,
  insertBlock,
  insertShots,
  insertDoneMark,
  toggleDone,
  pickAndInsertImage,
  linkImagesWhenSaved,
} from "./editor";
import { deleteImage, openImageViewer, setImageWidth, CALLOUT_KINDS, CALLOUT_COLORS, calloutKind } from "./livemarks";
import type { MenuEntry, MenuItem } from "./menu";

/** The menu's icon for each of the callout icons drawn in the editor (livemarks ICONS). */
const CALLOUT_ICONS: Record<string, MenuItem["icon"]> = {
  pencil: Pencil,
  info: Info,
  flame: Flame,
  check: CircleCheck,
  help: CircleQuestionMark,
  alert: TriangleExclamationPoint,
  zap: Zap,
  quote: Quote,
};

/** The type list behind a callout's icon, each with its own icon and color; the current type is checked. */
export function calloutTypeMenu(current: string, pick: (type: string) => void): MenuEntry[] {
  const now = calloutKind(current).type;
  return CALLOUT_KINDS.map((k) => ({
    label: k.label,
    icon: CALLOUT_ICONS[k.icon],
    iconColor: `rgb(${CALLOUT_COLORS[k.color]})`,
    checked: k.type === now,
    action: () => pick(k.type),
  }));
}

export function emptyAreaMenu(): MenuEntry[] {
  return [
    { label: "New note", icon: SquarePen, action: () => app.newNote("") },
    { label: "New folder", icon: FolderPlus, action: () => app.newFolder("") },
  ];
}

function copyPathItem(path: string): MenuEntry {
  return {
    label: "Copy path",
    icon: Clipboard,
    submenu: [
      { label: "Copy relative path", action: () => app.copyPath(path, false) },
      { label: "Copy absolute path", action: () => app.copyPath(path, true) },
    ],
  };
}

/** Menu for a Shift+click selection of several rows. */
export function selectionMenu(paths: string[]): MenuEntry[] {
  return [
    { label: `Move ${paths.length} items to…`, icon: FolderInput, action: () => app.moveManyTo(paths) },
    "sep",
    { label: `Delete ${paths.length} items`, icon: Trash, danger: true, action: () => app.removeMany(paths) },
  ];
}

export function fileMenu(path: string): MenuEntry[] {
  return [
    { label: "Open in new tab", icon: SquarePlus, action: () => void app.open(path, { newTab: true }) },
    { label: "Open to the right", icon: Columns2, action: () => app.openToRight(path) },
    ...(isTauri ? [{ label: "Open in new window", icon: AppWindow, action: () => app.openInNewWindow(path) }] : []),
    "sep",
    { label: "Make a copy", icon: Copy, action: () => app.duplicate(path) },
    { label: "Move file to…", icon: FolderInput, action: () => app.moveTo(path) },
    { label: "Merge entire file with…", icon: GitMerge, action: () => app.mergeWith(path) },
    "sep",
    copyPathItem(path),
    "sep",
    { label: "Show in Explorer", icon: FolderOpen, action: () => app.reveal(path) },
    "sep",
    { label: "Rename…", icon: Pencil, shortcut: "F2", action: () => void (app.renamingPath = path) },
    { label: "Delete", icon: Trash, danger: true, action: () => app.remove(path) },
  ];
}

export function folderMenu(path: string): MenuEntry[] {
  return [
    { label: "New note", icon: SquarePen, action: () => app.newNote(path) },
    { label: "New folder", icon: FolderPlus, action: () => app.newFolder(path) },
    "sep",
    { label: "Make a copy", icon: Copy, action: () => app.duplicate(path) },
    { label: "Move folder to…", icon: FolderInput, action: () => app.moveTo(path) },
    "sep",
    copyPathItem(path),
    "sep",
    { label: "Show in Explorer", icon: FolderOpen, action: () => app.reveal(path) },
    "sep",
    { label: "Rename…", icon: Pencil, shortcut: "F2", action: () => void (app.renamingPath = path) },
    { label: "Delete", icon: Trash, danger: true, action: () => app.remove(path) },
  ];
}

/** Text the "Search for" item uses: only an explicit selection, never the word under the cursor. */
function searchText(view: EditorView): string {
  const sel = view.state.selection.main;
  return sel.empty ? "" : view.state.sliceDoc(sel.from, sel.to).trim();
}

function replaceSelection(view: EditorView, text: string) {
  view.dispatch(view.state.replaceSelection(text), { scrollIntoView: true, userEvent: "input.paste" });
  view.focus();
}

/** The image under a right-click, if any. */
function imageAt(e?: MouseEvent): HTMLElement | null {
  return (e?.target as HTMLElement | null)?.closest?.<HTMLElement>(".cm-image:not(.cm-image-missing)") ?? null;
}

/** Menu for a right-clicked image: open, size presets, copy, reveal. */
function imageMenu(view: EditorView, el: HTMLElement): MenuEntry[] {
  const pos = view.posAtDOM(el);
  const nth = Number(el.dataset.nth ?? 0);
  const name = el.dataset.image;
  const src = el.querySelector("img")?.src ?? "";
  const size = (w: number | null) => () => {
    setImageWidth(view, pos, nth, w);
    view.focus();
  };
  return [
    { label: "Open image", icon: Maximize2, action: () => openImageViewer(src) },
    {
      label: "Size",
      icon: Scaling,
      submenu: [
        { label: "Small", shortcut: "300 px", action: size(300) },
        { label: "Medium", shortcut: "500 px", action: size(500) },
        { label: "Large", shortcut: "700 px", action: size(700) },
        "sep",
        { label: "Original size", action: size(null) },
      ],
    },
    ...(name !== undefined
      ? [
          "sep" as const,
          { label: "Copy image", icon: Copy, action: () => api.copyImage(name).catch((e) => app.fail(e)) },
          { label: "Show in Explorer", icon: FolderOpen, action: () => api.revealAttachment(name).catch((e) => app.fail(e)) },
        ]
      : []),
    "sep",
    {
      label: "Delete image",
      icon: Trash,
      shortcut: "Del",
      danger: true,
      action: () => {
        deleteImage(view, pos, nth);
        view.focus();
      },
    },
  ];
}

/** The link chip or video card under a right-click, if any. */
function linkElAt(e?: MouseEvent): HTMLElement | null {
  return (e?.target as HTMLElement | null)?.closest?.<HTMLElement>(".cm-link, .cm-video") ?? null;
}

/** Menu for a right-clicked link: open, copy, edit, or turn it back into plain text. */
function linkMenu(view: EditorView, el: HTMLElement): MenuEntry[] | null {
  const link = linkAt(view.state, view.posAtDOM(el));
  if (!link) return null;
  // Re-finds the link at action time: the note may have changed while the menu was open.
  const replace = (insert: string) => {
    const now = linkAt(view.state, link.from);
    if (!now || now.url !== link.url) return;
    view.dispatch({ changes: { from: now.from, to: now.to, insert }, userEvent: "input.link" });
    view.focus();
  };
  return [
    { label: "Open link", icon: ExternalLink, action: () => void api.openUrl(link.url).catch((e) => app.fail(e)) },
    { label: "Copy link", icon: Copy, action: () => void copyText(link.url).catch((e) => app.fail(e)) },
    "sep",
    {
      label: "Edit link…",
      icon: Link2,
      action: async () => {
        const edited = await app.editLink({ text: link.text, url: link.url });
        if (edited) replace(linkMarkdown(edited.text, edited.url));
        else view.focus();
      },
    },
    { label: "Remove link", icon: Unlink, action: () => replace(link.text || siteName(link.url)) },
  ];
}

/**
 * The editor's right-click menu. `clipboard` is what the clipboard held when the menu opened,
 * to grey out Paste when there is nothing to paste and to paste a screenshot as an image.
 */
export function editorMenu(
  view: EditorView,
  e?: MouseEvent,
  clipboard: ClipboardContents = { text: null, image: false },
): MenuEntry[] {
  const image = imageAt(e);
  if (image) return imageMenu(view, image);
  const linkEl = linkElAt(e);
  const links = linkEl && linkMenu(view, linkEl);
  if (links) return links;
  const run = (cmd: (v: EditorView) => boolean) => () => {
    cmd(view);
    view.focus();
  };
  const selected = () => {
    const s = view.state.selection.main;
    return view.state.sliceDoc(s.from, s.to);
  };
  const query = searchText(view);
  const short = query.length > 24 ? query.slice(0, 24) + "…" : query;
  const hasSelection = view.state.selection.ranges.some((r) => !r.empty);
  const main = view.state.selection.main;
  // Nothing left to select: an empty note, or the whole note already selected.
  const allSelected = main.from === 0 && main.to === view.state.doc.length;
  // Color of the highlight at the cursor, checked in Format → Highlight.
  const hl = highlightAt(view.state);
  // Heading level of the cursor's line (0 = Body), checked in the Paragraph menu.
  const level = view.state.doc.lineAt(main.head).text.match(/^\s*(#{1,6})\s/)?.[1].length ?? 0;

  return [
    ...(query ? [{ label: `Search for "${short}"`, icon: Search, action: () => app.searchFor(query) }, "sep" as const] : []),
    {
      label: "Format",
      icon: Brush,
      submenu: [
        { label: "Bold", icon: LetterB, shortcut: "Ctrl+B", action: run(wrapWith("**")) },
        { label: "Italic", icon: Italic, shortcut: "Ctrl+I", action: run(wrapWith("*")) },
        { label: "Strikethrough", icon: Strikethrough, action: run(wrapWith("~~")) },
        {
          label: "Highlight",
          icon: Highlighter,
          submenu: [
            { label: "Default", icon: Highlighter, checked: hl === "default", action: run(setHighlight(null)) },
            ...HIGHLIGHT_COLORS.map((c) => ({
              label: c.label,
              swatch: `var(--swatch-${c.key})`,
              checked: hl === c.key,
              action: run(setHighlight(c.key)),
            })),
          ],
        },
        "sep",
        { label: "Code", icon: Code, shortcut: "Ctrl+E", action: run(wrapWith("`")) },
        { label: "Comment", icon: MessageSquare, action: run(wrapWith("%%")) },
        "sep",
        { label: "Toggle done", icon: Check, shortcut: "Ctrl+D", action: run(toggleDone) },
      ],
    },
    {
      label: "Paragraph",
      icon: Pilcrow,
      submenu: [
        { label: "Bullet list", icon: List, action: run(setParagraph("bullet")) },
        { label: "Numbered list", icon: ListOrdered, action: run(setParagraph("numbered")) },
        { label: "Task list", icon: ListTodo, action: run(setParagraph("task")) },
        "sep",
        { label: "Heading 1", icon: Heading1, checked: level === 1, action: run(setParagraph("h1")) },
        { label: "Heading 2", icon: Heading2, checked: level === 2, action: run(setParagraph("h2")) },
        { label: "Heading 3", icon: Heading3, checked: level === 3, action: run(setParagraph("h3")) },
        { label: "Heading 4", icon: Heading4, checked: level === 4, action: run(setParagraph("h4")) },
        { label: "Heading 5", icon: Heading5, checked: level === 5, action: run(setParagraph("h5")) },
        { label: "Heading 6", icon: Heading6, checked: level === 6, action: run(setParagraph("h6")) },
        { label: "Body", icon: Type, checked: level === 0, action: run(setParagraph("body")) },
        "sep",
        { label: "Quote", icon: TextQuote, action: run(setParagraph("quote")) },
      ],
    },
    {
      label: "Insert",
      icon: ListPlus,
      submenu: [
        {
          label: "Shots list…",
          icon: Clapperboard,
          action: async () => {
            const range = await app.askShots();
            if (range) insertShots(range)(view);
            view.focus();
          },
        },
        "sep",
        { label: "Done", icon: Check, action: run(insertDoneMark) },
        "sep",
        ...(isTauri
          ? [{ label: "Image…", icon: ImagePlus, action: () => pickAndInsertImage(view).catch((e) => app.fail(e)) }]
          : []),
        { label: "Callout", icon: Info, action: run(insertBlock("callout")) },
        { label: "Code block", icon: SquareCode, action: run(insertBlock("code")) },
        { label: "Horizontal rule", icon: Minus, action: run(insertBlock("rule")) },
      ],
    },
    "sep",
    { label: "Clear formatting", icon: Eraser, action: run(clearFormatting) },
    "sep",
    {
      label: "Cut",
      disabled: !hasSelection,
      icon: Scissors,
      shortcut: "Ctrl+X",
      action: async () => {
        const text = selected();
        if (!text) return;
        await copyText(text);
        replaceSelection(view, "");
      },
    },
    {
      label: "Copy",
      disabled: !hasSelection,
      icon: Copy,
      shortcut: "Ctrl+C",
      action: async () => {
        const text = selected();
        if (text) await copyText(text);
        view.focus();
      },
    },
    {
      label: "Paste",
      disabled: clipboard.text === "" && !clipboard.image,
      icon: ClipboardPaste,
      shortcut: "Ctrl+V",
      action: async () => {
        // No text but an image (a screenshot): save it and link it, as Ctrl+V does.
        if (clipboard.text === "" && clipboard.image) {
          await linkImagesWhenSaved(view, api.pasteClipboardImage(`${newImageStem()}.png`));
          view.focus();
          return;
        }
        replaceSelection(view, await readClipboard());
      },
    },
    {
      label: "Paste as plain text",
      disabled: clipboard.text === "",
      icon: ClipboardType,
      shortcut: "Ctrl+Shift+V",
      // The editor is plain text already; this also strips stray formatting characters like \r.
      action: async () => replaceSelection(view, (await readClipboard()).replace(/\r\n?/g, "\n")),
    },
    {
      label: "Select all",
      disabled: allSelected,
      icon: SquareDashedMousePointer,
      shortcut: "Ctrl+A",
      action: () => {
        selectAll(view);
        view.focus();
      },
    },
  ];
}

/** Moves the cursor to the right-clicked spot unless it's inside the current selection. */
export function placeCursorForMenu(view: EditorView, e: MouseEvent) {
  // Moving into an image's line would turn it back into raw text under the menu.
  if (imageAt(e)) return;
  const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
  if (pos === null) return;
  const inSelection = view.state.selection.ranges.some((r) => !r.empty && pos >= r.from && pos <= r.to);
  if (!inSelection) view.dispatch({ selection: EditorSelection.cursor(pos) });
}
