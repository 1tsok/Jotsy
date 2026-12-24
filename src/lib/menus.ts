// Builders for the right-click menus: sidebar (empty area, file, folder) and editor.

import type { Command, EditorView } from "@codemirror/view";
import { EditorSelection, EditorState } from "@codemirror/state";
import { selectAll, toggleComment } from "@codemirror/commands";
import { languageByName, PLAIN } from "./codelang";
import { chosenLanguage } from "./langchoice";
import { bookmarkedLines, clearBookmarks, nextBookmark, prevBookmark, toggleBookmark } from "./bookmarks";
import { changeCase, joinLines, removeDuplicateLines, removeEmptyLines, sortLinesAsc, sortLinesDesc } from "./lines";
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
  FileCog,
  Save,
  Undo2,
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
  FileDiff,
  GitCompare,
  Pin,
  PinOff,
  ScrollText,
  CopyMinus,
  ListX,
  Merge,
  Rows3,
  CaseSensitive,
  CaseUpper,
  CaseLower,
  MessageSquareCode,
  Bookmark,
  BookmarkX,
  Braces,
  Minimize2,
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
  Table,
  PanelTopClose,
  PanelBottomClose,
  PanelLeftClose,
  PanelRightClose,
  TextAlignStart,
  TextAlignCenter,
  TextAlignEnd,
  ArrowUp,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowDownAZ,
  ArrowUpZA,
  X,
  SquareX,
  CopyX,
  Space,
  ArrowRightToLine,
  Ruler,
  Replace,
  CornerDownLeft,
  Languages,
  FileSearch,
} from "@lucide/svelte";
import { app, isDiskCopy } from "./app.svelte";
import { isCode, isJson, trimTrailing, INDENT_SIZES, type Indent } from "./codefile";
import { ENCODING_CHOICES, EOL_CHOICES, EOL_LABELS, encodingLabel, sameEncoding, type FileFormat } from "./fileformat";
import { hotkeys, type CommandId } from "./hotkeys.svelte";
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
import { focusTableAbove, tableTargetAt, type TableTarget } from "./tables";
import type { MenuEntry, MenuItem } from "./menu";

/** Groups of menu items with a divider between them; empty groups drop out. */
function groups(...gs: MenuItem[][]): MenuEntry[] {
  return gs.filter((g) => g.length).flatMap((g, i) => (i ? ["sep" as const, ...g] : g));
}

/**
 * Menu for a right-clicked table: Row and Column submenus and sorting by the clicked column.
 * In the cell being edited the clipboard items come first. Items that can't apply to the
 * clicked cell (moving the first column left, anything but adding below the header) are left out.
 */
function tableMenu(t: TableTarget, clipboard: ClipboardContents): MenuEntry[] {
  const body = t.row > 0;
  const rowItems = groups(
    [
      ...(body ? [{ label: "Add row above", icon: PanelTopClose, action: () => t.insertRow(false) }] : []),
      { label: "Add row below", icon: PanelBottomClose, action: () => t.insertRow(true) },
    ],
    [
      ...(t.row > 1 ? [{ label: "Move row up", icon: ArrowUp, action: () => t.moveRow(-1) }] : []),
      ...(body && t.row < t.rows - 1 ? [{ label: "Move row down", icon: ArrowDown, action: () => t.moveRow(1) }] : []),
    ],
    body
      ? [
          { label: "Duplicate row", icon: Copy, action: () => t.duplicateRow() },
          { label: "Delete row", icon: Trash, danger: true, action: () => t.deleteRow() },
        ]
      : [],
  );
  const columnItems = groups(
    [
      { label: "Add column to the left", icon: PanelLeftClose, action: () => t.insertColumn(false) },
      { label: "Add column to the right", icon: PanelRightClose, action: () => t.insertColumn(true) },
    ],
    [
      ...(t.col > 0 ? [{ label: "Move column left", icon: ArrowLeft, action: () => t.moveColumn(-1) }] : []),
      ...(t.col < t.cols - 1 ? [{ label: "Move column right", icon: ArrowRight, action: () => t.moveColumn(1) }] : []),
    ],
    [
      { label: "Align left", icon: TextAlignStart, action: () => t.setAlign(null) },
      { label: "Align center", icon: TextAlignCenter, action: () => t.setAlign("center") },
      { label: "Align right", icon: TextAlignEnd, action: () => t.setAlign("right") },
    ],
    [
      { label: "Duplicate column", icon: Copy, action: () => t.duplicateColumn() },
      ...(t.cols > 1 ? [{ label: "Delete column", icon: Trash, danger: true, action: () => t.deleteColumn() }] : []),
    ],
  );
  const clip: MenuItem[] = t.editing
    ? [
        {
          label: "Cut",
          icon: Scissors,
          shortcut: "Ctrl+X",
          disabled: !t.selectedText,
          action: async () => {
            const text = t.selectedText;
            t.replaceSelection("");
            await copyText(text).catch((e) => app.fail(e));
          },
        },
        {
          label: "Copy",
          icon: Copy,
          shortcut: "Ctrl+C",
          disabled: !t.selectedText,
          action: async () => {
            t.restoreSelection();
            await copyText(t.selectedText).catch((e) => app.fail(e));
          },
        },
        {
          label: "Paste",
          icon: ClipboardPaste,
          shortcut: "Ctrl+V",
          disabled: clipboard.text === "",
          action: async () => t.replaceSelection(await readClipboard()),
        },
        {
          label: "Paste as plain text",
          icon: ClipboardType,
          shortcut: "Ctrl+Shift+V",
          disabled: clipboard.text === "",
          action: async () => t.replaceSelection(await readClipboard()),
        },
        { label: "Select all", icon: SquareDashedMousePointer, shortcut: "Ctrl+A", action: () => t.selectAll() },
      ]
    : t.block
      ? [
          {
            label: "Cut",
            icon: Scissors,
            shortcut: "Ctrl+X",
            action: async () => {
              const tsv = t.copyBlock();
              t.clearBlockCells();
              await copyText(tsv).catch((e) => app.fail(e));
            },
          },
          {
            label: "Copy",
            icon: Copy,
            shortcut: "Ctrl+C",
            action: async () => copyText(t.copyBlock()).catch((e) => app.fail(e)),
          },
          {
            label: "Paste",
            icon: ClipboardPaste,
            shortcut: "Ctrl+V",
            disabled: clipboard.text === "",
            action: async () => t.pasteBlock(await readClipboard()),
          },
          {
            label: "Clear cells",
            icon: Eraser,
            shortcut: "Del",
            action: () => t.clearBlockCells(),
          },
        ]
      : [];
  const blockFormat: MenuItem[] =
    t.block && !t.editing
      ? [{ label: "Clear formatting", icon: Eraser, action: () => t.formatBlockCells(clearFormatting) }]
      : [];
  // Text selected in the cell: Search and Format, as for text in the note. Paragraph and
  // Insert can't apply inside a cell, so they show greyed out.
  const selected = t.editing && t.selectedText.trim() ? t.selectedText.trim() : "";
  const short = selected.length > 24 ? selected.slice(0, 24) + "…" : selected;
  const hl = highlightAt(
    EditorState.create({ doc: t.cellText, selection: EditorSelection.range(t.selection.start, t.selection.end) }),
  );
  const run = (cmd: Command) => () => t.format(cmd);
  const formatting: MenuItem[][] = selected
    ? [
        [{ label: `Search for "${short}"`, icon: Search, action: () => app.searchFor(selected) }],
        [
          { label: "Format", icon: Brush, submenu: formatSubmenu(run, hl, false) },
          { label: "Paragraph", icon: Pilcrow, disabled: true, submenu: [] },
          { label: "Insert", icon: ListPlus, disabled: true, submenu: [] },
        ],
        [{ label: "Clear formatting", icon: Eraser, action: run(clearFormatting) }],
      ]
    : [];
  return groups(
    ...formatting,
    clip,
    blockFormat,
    [
      { label: "Row", icon: Table, submenu: rowItems },
      { label: "Column", icon: Table, submenu: columnItems },
    ],
    [
      { label: "Sort by column (A to Z)", icon: ArrowDownAZ, action: () => t.sort(false) },
      { label: "Sort by column (Z to A)", icon: ArrowUpZA, action: () => t.sort(true) },
    ],
    [{ label: "Delete table", icon: Trash, danger: true, action: () => t.deleteTable() }],
  );
}

/**
 * The Format submenu: inline marks and highlight colors. `run` applies a command where the
 * menu was opened (the note, or a table cell); Toggle done only makes sense in the note.
 */
function formatSubmenu(
  run: (cmd: Command) => () => void,
  hl: ReturnType<typeof highlightAt>,
  withDone: boolean,
): MenuEntry[] {
  return [
    { label: "Bold", icon: LetterB, shortcut: hotkeys.key("bold"), action: run(wrapWith("**")) },
    { label: "Italic", icon: Italic, shortcut: hotkeys.key("italic"), action: run(wrapWith("*")) },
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
    { label: "Code", icon: Code, shortcut: hotkeys.key("code"), action: run(wrapWith("`")) },
    { label: "Comment", icon: MessageSquare, action: run(wrapWith("%%")) },
    ...(withDone ? ["sep" as const, { label: "Toggle done", icon: Check, shortcut: hotkeys.key("done"), action: run(toggleDone) }] : []),
  ];
}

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

/** The status bar's indent menu for the active code file. */
export function indentMenu(now: Indent): MenuEntry[] {
  const set = (i: Indent, convert = false) => () => app.setFileIndent(i, convert);
  return [
    { label: "Indent with spaces", icon: Space, checked: !now.tabs, action: set({ ...now, tabs: false }) },
    { label: "Indent with tabs", icon: ArrowRightToLine, checked: now.tabs, action: set({ ...now, tabs: true }) },
    {
      label: now.tabs ? "Tab width" : "Indent size",
      icon: Ruler,
      submenu: INDENT_SIZES.map((size) => ({ label: String(size), checked: now.size === size, action: set({ ...now, size }) })),
    },
    "sep",
    { label: "Convert indentation to spaces", icon: Replace, action: set({ ...now, tabs: false }, true) },
    { label: "Convert indentation to tabs", icon: Replace, action: set({ ...now, tabs: true }, true) },
    ...(app.rulesNow ? ["sep" as const, { label: "Open .editorconfig", icon: FileCog, action: () => app.openEditorConfig() }] : []),
  ];
}

/** Offered at once; the rest are in "All languages…". */
const MENU_LANGUAGES = ["Python", "JavaScript", "JSON", "YAML", "XML", "Shell", "PowerShell"];

/** The status bar's language menu for the code file `name`. */
export function languageMenu(name: string): MenuEntry[] {
  const chosen = chosenLanguage(name);
  const names = chosen && chosen !== PLAIN && !MENU_LANGUAGES.includes(chosen) ? [chosen, ...MENU_LANGUAGES] : MENU_LANGUAGES;
  const item = (value: string, label = value) => ({ label, checked: chosen === value, action: () => app.setFileLanguage(value) });
  return [
    { label: `Auto (${languageByName(name)?.name ?? "Plain text"})`, checked: chosen === null, action: () => app.setFileLanguage(null) },
    "sep",
    ...names.map((n) => item(n)),
    item(PLAIN, "Plain text"),
    "sep",
    { label: "All languages…", action: () => app.pickFileLanguage() },
  ];
}

/** The status bar's menu for how the active code file is stored. Picking saves it that way. */
export function formatMenu(now: FileFormat): MenuEntry[] {
  const set = (f: FileFormat) => () => app.setFileFormat(f);
  // A file in an encoding or with line endings the menu doesn't offer still shows them, checked.
  const eols = EOL_CHOICES.some((c) => c.eol === now.eol) ? EOL_CHOICES : [...EOL_CHOICES, { eol: now.eol, label: `Classic Mac (${EOL_LABELS[now.eol]})` }];
  const encodings = ENCODING_CHOICES.some((c) => sameEncoding(c, now)) ? ENCODING_CHOICES : [...ENCODING_CHOICES, now];
  return [
    ...eols.map(({ eol, label }) => ({ label, icon: CornerDownLeft, checked: now.eol === eol, action: set({ ...now, eol }) })),
    "sep",
    { label: "Reopen with encoding…", icon: FileSearch, action: () => app.reopenWithEncoding() },
    {
      label: "Save with encoding",
      icon: Languages,
      submenu: encodings.map((c) => ({
        label: encodingLabel(c.encoding, c.bom),
        checked: sameEncoding(c, now),
        action: set({ ...now, encoding: c.encoding, bom: c.bom }),
      })),
    },
  ];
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
    { label: "Rename…", icon: Pencil, shortcut: hotkeys.key("rename"), action: () => void (app.renamingPath = path) },
    { label: "Delete", icon: Trash, danger: true, action: () => app.remove(path) },
  ];
}

/** Menu for a tab. The only one a file outside the vault has, as the tree doesn't show it. */
export function tabMenu(path: string, close: () => void, split = false): MenuEntry[] {
  // The saved text "Compare with disk" shows: nothing to do with it but close it.
  if (isDiskCopy(path)) return [{ label: "Close", icon: X, action: close }];
  const unsaved: MenuEntry[] = app.unsaved.has(path)
    ? [
        { label: "Save", icon: Save, shortcut: hotkeys.key("save"), action: () => void app.saveFile(path) },
        { label: "Revert file", icon: Undo2, action: () => app.revert(path) },
        { label: "Compare with disk", icon: FileDiff, action: () => app.compareWithDisk(path) },
        "sep",
      ]
    : [];
  const pinned = app.isPinned(path);
  return [
    ...unsaved,
    pinned
      ? { label: "Unpin tab", icon: PinOff, action: () => app.togglePin(path) }
      : { label: "Pin tab", icon: Pin, action: () => app.togglePin(path) },
    // The key is a hint, shown on every tab. With the cursor in code, F2 goes to the next bookmark instead.
    { label: "Rename…", icon: Pencil, shortcut: hotkeys.key("rename"), action: () => void (app.renamingTab = path) },
    "sep",
    { label: "Compare with…", icon: GitCompare, action: () => void app.compareWith(path) },
    "sep",
    { label: "Show in Explorer", icon: FolderOpen, action: () => app.reveal(path) },
    { label: "Copy path", icon: Clipboard, action: () => app.copyPath(path, true) },
    "sep",
    // Keys in menus are hints, shown on every tab, though they act on the active one.
    { label: "Close", icon: X, shortcut: hotkeys.key("closeTab"), action: close },
    // Pinned tabs stay open whichever of these is used.
    { label: "Close others", icon: SquareX, action: () => void app.closeTabs(path, "others", split) },
    { label: "Close to the right", icon: ArrowRightToLine, action: () => void app.closeTabs(path, "right", split) },
    { label: "Close saved", icon: CircleCheck, action: () => void app.closeTabs(path, "saved", split) },
    { label: "Close all", icon: CopyX, action: () => void app.closeTabs(path, "all", split) },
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
    { label: "Rename…", icon: Pencil, shortcut: hotkeys.key("rename"), action: () => void (app.renamingPath = path) },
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
  const table = tableTargetAt(e);
  if (table) return tableMenu(table, clipboard);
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
  const code = isCode(view.state);
  // Nothing left to select: an empty note, or the whole note already selected.
  const allSelected = main.from === 0 && main.to === view.state.doc.length;
  // Color of the highlight at the cursor, checked in Format → Highlight.
  const hl = highlightAt(view.state);
  // Heading level of the cursor's line (0 = Body), checked in the Paragraph menu.
  const level = view.state.doc.lineAt(main.head).text.match(/^\s*(#{1,6})\s/)?.[1].length ?? 0;

  // Markdown only: code gets just the clipboard items.
  const formatting: MenuEntry[] = [
    {
      label: "Format",
      icon: Brush,
      submenu: formatSubmenu(run, hl, true),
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
        {
          label: "Table",
          icon: Table,
          action: () => {
            insertBlock("table")(view);
            focusTableAbove(view);
          },
        },
        { label: "Horizontal rule", icon: Minus, action: run(insertBlock("rule")) },
      ],
    },
    "sep",
    { label: "Clear formatting", icon: Eraser, action: run(clearFormatting) },
    "sep",
  ];

  return [
    ...(query ? [{ label: `Search for "${short}"`, icon: Search, action: () => app.searchFor(query) }, "sep" as const] : []),
    ...(code ? [] : formatting),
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
      disabled: clipboard.text === "" && (code || !clipboard.image),
      icon: ClipboardPaste,
      shortcut: "Ctrl+V",
      action: async () => {
        // No text but an image (a screenshot): save it and link it, as Ctrl+V does.
        if (!code && clipboard.text === "" && clipboard.image) {
          await linkImagesWhenSaved(view, () => api.pasteClipboardImage(`${newImageStem()}.png`));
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
    ...(code
      ? [
          "sep" as const,
          {
            label: "Trim trailing whitespace",
            icon: Eraser,
            disabled: trimTrailing(view.state).length === 0,
            shortcut: hotkeys.key("trimWhitespace") || undefined,
            action: () => app.trimWhitespace(view),
          },
          {
            label: "Follow file changes",
            icon: ScrollText,
            checked: app.following.has(app.active ?? ""),
            action: () => {
              const path = app.active;
              if (!path) return;
              if (app.following.has(path)) app.unfollow(path);
              else app.setFollow(path, true);
            },
          },
          {
            label: "Toggle comment",
            icon: MessageSquareCode,
            shortcut: "Ctrl+/",
            action: () => {
              toggleComment(view);
              view.focus();
            },
          },
          {
            label: "Lines",
            icon: Rows3,
            submenu: [
              lineItem(view, "Sort lines A→Z", ArrowDownAZ, sortLinesAsc, "sortLines"),
              lineItem(view, "Sort lines Z→A", ArrowUpZA, sortLinesDesc, "sortLinesDesc"),
              lineItem(view, "Remove duplicate lines", CopyMinus, removeDuplicateLines, "removeDuplicateLines"),
              lineItem(view, "Remove empty lines", ListX, removeEmptyLines, "removeEmptyLines"),
              lineItem(view, "Join lines", Merge, joinLines, "joinLines"),
            ],
          },
          {
            label: "Case",
            icon: CaseSensitive,
            submenu: [
              lineItem(view, "UPPERCASE", CaseUpper, changeCase("upper"), "upperCase"),
              lineItem(view, "lowercase", CaseLower, changeCase("lower"), "lowerCase"),
              lineItem(view, "Title Case", Type, changeCase("title"), "titleCase"),
            ],
          },
          {
            label: "Bookmarks",
            icon: Bookmark,
            submenu: [
              lineItem(view, "Toggle bookmark", Bookmark, toggleBookmark, "toggleBookmark"),
              { ...lineItem(view, "Next bookmark", ArrowDown, nextBookmark, "nextBookmark"), disabled: !bookmarkedLines(view.state).length },
              { ...lineItem(view, "Previous bookmark", ArrowUp, prevBookmark, "prevBookmark"), disabled: !bookmarkedLines(view.state).length },
              "sep" as const,
              {
                label: "Remove all bookmarks",
                icon: BookmarkX,
                disabled: !bookmarkedLines(view.state).length,
                action: () => {
                  clearBookmarks(view);
                  view.focus();
                },
              },
            ],
          },
          { label: "Go to line…", icon: ListOrdered, shortcut: hotkeys.key("goToLine") || undefined, action: () => app.askGoToLine() },
          ...(isJson(view.state)
            ? [
                "sep" as const,
                { label: "Format JSON", icon: Braces, shortcut: hotkeys.key("formatJson") || undefined, action: () => app.formatJson(view) },
                { label: "Minify JSON", icon: Minimize2, shortcut: hotkeys.key("minifyJson") || undefined, action: () => app.formatJson(view, true) },
              ]
            : []),
        ]
      : []),
  ];
}

/** A Lines, Case or Bookmarks item: runs `command` in the editor, shown with its hotkey. */
function lineItem(view: EditorView, label: string, icon: MenuItem["icon"], command: Command, id: CommandId): MenuItem {
  return {
    label,
    icon,
    shortcut: hotkeys.key(id) || undefined,
    action: () => {
      command(view);
      view.focus();
    },
  };
}

/** Moves the cursor to the right-clicked spot unless it's inside the current selection. */
export function placeCursorForMenu(view: EditorView, e: MouseEvent) {
  // Moving into an image's line would turn it back into raw text under the menu.
  if (imageAt(e)) return;
  // Moving onto a table's lines would show its Markdown under the menu.
  if ((e.target as HTMLElement | null)?.closest?.(".cm-table-wrap")) return;
  const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
  if (pos === null) return;
  const inSelection = view.state.selection.ranges.some((r) => !r.empty && pos >= r.from && pos <= r.to);
  if (!inSelection) view.dispatch({ selection: EditorSelection.cursor(pos) });
}
