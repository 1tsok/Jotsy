// Keyboard shortcuts the user can change in Settings. Each command has one key combination,
// written like "Ctrl+Shift+N"; only the changed ones are stored ("" means none).

interface HotkeyCommand {
  label: string;
  key: string;
}

const defs = {
  newNote: { label: "New note in the selected folder", key: "Ctrl+N" },
  newFolder: { label: "New folder in the selected folder", key: "Ctrl+Shift+N" },
  newTab: { label: "New tab (note in the vault root)", key: "Ctrl+T" },
  closeTab: { label: "Close tab", key: "Ctrl+W" },
  reopenTab: { label: "Reopen closed tab", key: "Ctrl+Shift+T" },
  nextTab: { label: "Next tab", key: "Ctrl+Tab" },
  prevTab: { label: "Previous tab", key: "Ctrl+Shift+Tab" },
  openFile: { label: "Open file…", key: "Ctrl+O" },
  quickOpen: { label: "Go to file by name…", key: "Ctrl+P" },
  save: { label: "Save", key: "Ctrl+S" },
  saveAs: { label: "Save as…", key: "Ctrl+Shift+S" },
  rename: { label: "Rename the selected item", key: "F2" },
  bold: { label: "Bold", key: "Ctrl+B" },
  italic: { label: "Italic", key: "Ctrl+I" },
  code: { label: "Inline code", key: "Ctrl+E" },
  done: { label: "Mark the line done, or open again", key: "Ctrl+D" },
  find: { label: "Find in note", key: "Ctrl+F" },
  replace: { label: "Replace in note", key: "Ctrl+H" },
  searchNotes: { label: "Search all notes", key: "Ctrl+Shift+F" },
  focusTree: { label: "Go to the files tree", key: "Ctrl+Shift+E" },
  toggleSidebar: { label: "Show or hide the sidebar", key: "Ctrl+\\" },
  settings: { label: "Settings", key: "Ctrl+," },
  zoomIn: { label: "Larger text", key: "Ctrl+=" },
  zoomOut: { label: "Smaller text", key: "Ctrl+-" },
  zoomReset: { label: "Text at its default size", key: "Ctrl+0" },
  whitespace: { label: "Show all whitespace in code, or go back", key: "Ctrl+Shift+8" },
  trimWhitespace: { label: "Trim trailing whitespace in code", key: "" },
  lineNumbers: { label: "Show or hide line numbers in code", key: "Alt+L" },
  wordWrap: { label: "Wrap long lines in code, or not", key: "Alt+Z" },
  goToLine: { label: "Go to line…", key: "Ctrl+G" },
  toggleBookmark: { label: "Bookmark the line in code, or take it off", key: "Ctrl+F2" },
  nextBookmark: { label: "Next bookmark in code", key: "F2" },
  prevBookmark: { label: "Previous bookmark in code", key: "Shift+F2" },
  formatJson: { label: "Format JSON", key: "Alt+Shift+F" },
  minifyJson: { label: "Minify JSON", key: "" },
  upperCase: { label: "UPPERCASE in code", key: "Ctrl+Shift+U" },
  lowerCase: { label: "lowercase in code", key: "Ctrl+U" },
  titleCase: { label: "Title Case in code", key: "" },
  joinLines: { label: "Join lines in code", key: "Ctrl+J" },
  sortLines: { label: "Sort lines A→Z in code", key: "" },
  sortLinesDesc: { label: "Sort lines Z→A in code", key: "" },
  removeDuplicateLines: { label: "Remove duplicate lines in code", key: "" },
  removeEmptyLines: { label: "Remove empty lines in code", key: "" },
} satisfies Record<string, HotkeyCommand>;

export type CommandId = keyof typeof defs;
export const COMMANDS: Record<CommandId, HotkeyCommand> = defs;
export const COMMAND_IDS = Object.keys(defs) as CommandId[];

/**
 * These may have the same combination as Rename: with the cursor in code it's the bookmark's,
 * anywhere else (the files tree, a note) it renames.
 */
const CODE_FIRST: readonly CommandId[] = ["toggleBookmark", "nextBookmark", "prevBookmark"];
const canShare = (a: CommandId, b: CommandId) =>
  (a === "rename" && CODE_FIRST.includes(b)) || (b === "rename" && CODE_FIRST.includes(a));

const STORAGE_KEY = "jotsy.hotkeys";

/** Text editing relies on these, so no command can take them. */
const RESERVED: Record<string, string> = {
  "Ctrl+A": "Select all",
  "Ctrl+C": "Copy",
  "Ctrl+X": "Cut",
  "Ctrl+V": "Paste",
  "Ctrl+Shift+V": "Paste as plain text",
  "Ctrl+Z": "Undo",
  "Ctrl+Y": "Redo",
  "Ctrl+Shift+Z": "Redo",
  "Alt+F4": "Close the window",
};

/** Keys by position, so shortcuts also work in the Ukrainian layout. */
const CODES: Record<string, string> = {
  Comma: ",",
  Period: ".",
  Slash: "/",
  Semicolon: ";",
  Quote: "'",
  BracketLeft: "[",
  BracketRight: "]",
  Backslash: "\\",
  IntlBackslash: "\\",
  Minus: "-",
  Equal: "=",
  NumpadSubtract: "-",
  NumpadAdd: "=",
  Backquote: "`",
  Tab: "Tab",
};

/**
 * The combination a key press stands for, or null when it can't be a shortcut: plain typing,
 * a key used for editing (Enter, arrows…), or Ctrl+Alt, which is AltGr and types characters.
 */
export function comboOf(e: KeyboardEvent): string | null {
  if (e.metaKey || (e.ctrlKey && e.altKey)) return null;
  const code = e.code || (/^[a-z]$/i.test(e.key) ? `Key${e.key.toUpperCase()}` : e.key);
  const isF = /^F\d{1,2}$/.test(code);
  const key = /^Key[A-Z]$/.test(code) ? code.slice(3) : /^Digit\d$/.test(code) ? code.slice(5) : isF ? code : CODES[code];
  if (!key) return null;
  if (!e.ctrlKey && !e.altKey && !isF) return null;
  if (key === "Tab" && !e.ctrlKey) return null;
  return (e.ctrlKey ? "Ctrl+" : "") + (e.altKey ? "Alt+" : "") + (e.shiftKey ? "Shift+" : "") + key;
}

type Changes = Partial<Record<CommandId, string>>;

/** The stored changes, without anything this version doesn't know. */
function load(): Changes {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}") as Record<string, unknown>;
    const out: Changes = {};
    for (const id of COMMAND_IDS) if (typeof saved?.[id] === "string") out[id] = saved[id] as string;
    return out;
  } catch {
    return {};
  }
}

class Hotkeys {
  private changes = $state<Changes>(load());

  constructor() {
    // Another Jotsy window changed them.
    if (typeof window !== "undefined") {
      window.addEventListener("storage", (e) => {
        if (e.key === STORAGE_KEY || e.key === null) this.changes = load();
      });
    }
  }

  /** The command's combination; "" when it has none. */
  key(id: CommandId): string {
    return this.changes[id] ?? COMMANDS[id].key;
  }

  isChanged(id: CommandId): boolean {
    return this.key(id) !== COMMANDS[id].key;
  }

  /** The command a combination runs; `inCode`: with the cursor in a code file. */
  command(combo: string | null, inCode = false): CommandId | null {
    if (!combo) return null;
    const ids = COMMAND_IDS.filter((id) => this.key(id) === combo);
    return (inCode && ids[0] === "rename" && ids.find((id) => CODE_FIRST.includes(id))) || ids[0] || null;
  }

  /**
   * True for a default combination that was taken off its command. It must do nothing then,
   * not fall through to what the editor or the browser has on it.
   */
  isFreed(combo: string | null): boolean {
    return !!combo && !this.command(combo) && COMMAND_IDS.some((id) => COMMANDS[id].key === combo);
  }

  /** Gives the command a combination, or says why it can't have it. */
  assign(id: CommandId, combo: string): string | null {
    if (RESERVED[combo]) return `${combo} is reserved for ${RESERVED[combo]}.`;
    const owner = COMMAND_IDS.find((other) => other !== id && this.key(other) === combo && !canShare(id, other));
    if (owner) return `${combo} is already used by “${COMMANDS[owner].label}”.`;
    this.set(id, combo);
    return null;
  }

  clear(id: CommandId) {
    this.set(id, "");
  }

  /** Back to the default combination, unless another command has it now. */
  reset(id: CommandId): string | null {
    return this.assign(id, COMMANDS[id].key);
  }

  /** Every command back to its default combination. */
  resetAll() {
    this.changes = {};
    localStorage.removeItem(STORAGE_KEY);
  }

  private set(id: CommandId, combo: string) {
    const next = { ...this.changes, [id]: combo };
    if (combo === COMMANDS[id].key) delete next[id];
    this.changes = next;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  }

  /** A tooltip with the command's shortcut: "New note (Ctrl+N)". */
  hint(text: string, id: CommandId): string {
    return this.key(id) ? `${text} (${this.key(id)})` : text;
  }
}

export const hotkeys = new Hotkeys();
