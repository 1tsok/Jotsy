// Global app state (Svelte 5 runes). One instance per window, imported by components.

import { tick } from "svelte";
import { SvelteMap, SvelteSet } from "svelte/reactivity";
import { EditorState, Transaction, type StateEffect, type Text } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { isolateHistory } from "@codemirror/commands";
import {
  api,
  parentDir,
  displayName,
  isMarkdownFile,
  baseName,
  fileKind,
  isExternal,
  isTauri,
  copyText,
  type Entry,
  type SearchHit,
  type DropResult,
} from "./api";
import { moveBookmarks, saveBookmarks, savedBookmarks, setBookmarks } from "./bookmarks";
import { setSuggestWhileTyping } from "./codecomplete";
import { alreadySaved, refreshChanges } from "./changemarks";
import { compareDocs, hasDiffMarks, setDiff, type DiffChunk } from "./diffview";
import { createState, modeEffects, imageLinksSpec, insertImageLinks, syncAnnotation, type ShotRange } from "./editor";
import { progress } from "./notes";
import { syncFocus, setCalloutMenu } from "./livemarks";
import { loadAttachments } from "./attachments";
import { fileLanguageOptions, setLanguagePicker } from "./codelang";
import { chooseLanguage, choiceScope } from "./langchoice";
import type { ContextMenuState, PickOption } from "./menu";
import { calloutTypeMenu } from "./menus";
import { markNotesRead, notesSince, unreadNotes, VERSIONS, type VersionNotes } from "./whatsnew";
import { isUpdateMode, type UpdateHandle, type UpdateMode } from "./updates";
import { DEFAULT_ACCENT } from "./accents";
import {
  applyTypography,
  DEFAULT_TYPOGRAPHY,
  loadTypography,
  onTypographyChanged,
  saveTypography,
  stepSize,
  type Typography,
} from "./typography";
import { encodingLabel, REOPEN_CHOICES, sameEncoding, type FileFormat } from "./fileformat";
import { rulesFor, type EditorRules } from "./editorconfig";
import {
  chooseIndent,
  indentIn,
  refreshIndent,
  ruleIndent,
  indentSource,
  cleanUp,
  refreshWhitespace,
  reindent,
  trimTrailing,
  setIndentDefaults,
  setWhitespace,
  setLineNumbers as setNumbersDefault,
  setWrapCode as setWrapDefault,
  setIndentGuides as setGuidesDefault,
  refreshGuides,
  setMinimap as setMinimapDefault,
  refreshMinimap,
  refreshNumbers,
  refreshWrap,
  formatJson,
  INDENT_SIZES,
  type Indent,
  type IndentDefaults,
  type FinalNewline,
  type NewlineMode,
  type Whitespace,
} from "./codefile";

export type Theme = "system" | "light" | "dark";
export type SaveStatus = "saved" | "saving" | "error";

const SAVE_DELAY_MS = 500;
/** A Map that says when an entry is set or deleted. */
class WatchedMap<K, V> extends Map<K, V> {
  constructor(private readonly onChange: (key: K) => void) {
    super();
  }
  set(key: K, value: V) {
    super.set(key, value);
    // Map's constructor calls set before onChange exists.
    this.onChange?.(key);
    return this;
  }
  delete(key: K) {
    const had = super.delete(key);
    if (had) this.onChange(key);
    return had;
  }
}

const DISK_PREFIX = "disk:";
/** How many closed tabs Ctrl+Shift+T can bring back. */
const MAX_CLOSED_TABS = 20;
/** A read-only copy of a file as it is on disk, for "Compare with disk"; not a file of its own. */
export const isDiskCopy = (path: string | null | undefined) => !!path?.startsWith(DISK_PREFIX);
const fileName = (abs: string) => abs.split(/[\\/]/).pop() ?? abs;
/** Where a recent file lives, shortened to its last two folders: "…\shot_010\logs". */
export function folderHint(abs: string): string {
  const parts = abs.split(/[\\/]/).slice(0, -1);
  return parts.length > 3 ? "…\\" + parts.slice(-2).join("\\") : parts.join("\\");
}
/** How often a followed log is checked for new lines. */
const FOLLOW_POLL_MS = 1000;
/** A followed file bigger than this is read on from where it ended, not whole. */
const BIG_FILE = 1_000_000;
const countLines = (s: string) => s.split("\n").length - (s.endsWith("\n") ? 1 : 0);
/** Unsaved edits to code files are backed up this long after typing stops, for the next start. */
const BACKUP_DELAY_MS = 1000;

/** Code files wait for Ctrl+S; notes save themselves. */
const isCodePath = (path: string) => !isMarkdownFile(path);

export const SIDEBAR_DEFAULT = 240;
const SIDEBAR_MIN = 180;
const SIDEBAR_MAX = 480;
export const SPLIT_DEFAULT = 0.5;

const clampSidebar = (w: number) => Math.round(Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, w)));
const clampSplit = (r: number) => Math.min(0.8, Math.max(0.2, r));

/** A loaded note. `ref.path` is updated in place on rename so editor hooks stay correct. */
interface Doc {
  state: EditorState;
  ref: { path: string };
}

/** A button of a choose dialog; Cancel is always there. */
export type Choice = { value: string; label: string; primary?: boolean };

type Modal =
  | { kind: "choose"; title: string; body: string; choices: Choice[]; resolve: (value: string | null) => void }
  | { kind: "input"; title: string; placeholder: string; value: string; confirmLabel: string; resolve: (value: string | null) => void }
  | { kind: "confirm"; title: string; body: string; confirmLabel: string; danger: boolean; resolve: (ok: boolean) => void }
  | { kind: "pick"; title: string; placeholder: string; options: PickOption[]; resolve: (value: string | null) => void }
  | { kind: "shots"; resolve: (range: ShotRange | null) => void }
  | { kind: "link"; text: string; url: string; resolve: (link: LinkEdit | null) => void };

/** The fields of the Edit link dialog. */
export type LinkEdit = { text: string; url: string };
/** One side of the compare view: its heading, the file name its language comes from, its text. */

/** What the main window had open, restored on the next start. */
interface Session {
  tabs: string[];
  active: string | null;
  splitTabs: string[];
  splitPath: string | null;
  /** Pinned tabs, in either pane. */
  pinned?: string[];
  expanded: Record<string, boolean>;
  sidebarOpen: boolean;
  /** Cursor position per open note. */
  cursors: Record<string, number>;
}

const SESSION_KEY = "jotsy.session";
const INDENT_KEY = "jotsy.indent";
const WHITESPACE_KEY = "jotsy.whitespace";
const TRIM_KEY = "jotsy.trimTrailing";
const FINAL_NEWLINE_KEY = "jotsy.finalNewline";
const EDITORCONFIG_KEY = "jotsy.editorconfig";
const FINAL_NEWLINES: FinalNewline[] = ["off", "add", "one"];
/** The setting the hotkey goes back to after showing all whitespace. */
const WHITESPACE_BACK_KEY = "jotsy.whitespaceBack";

const LINE_NUMBERS_KEY = "jotsy.lineNumbers";
const WRAP_KEY = "jotsy.wrapCode";
const GUIDES_KEY = "jotsy.indentGuides";
const MINIMAP_KEY = "jotsy.minimap";
const SUGGEST_KEY = "jotsy.suggestWhileTyping";
const UPDATE_MODE_KEY = "jotsy.updates";
/** The version "Skip this version" was used on: no notice for it until a newer one comes. */
const SKIP_UPDATE_KEY = "jotsy.skipUpdate";
/** How often a running Jotsy looks for a new version, after the check at start. */
const UPDATE_CHECK_MS = 6 * 60 * 60 * 1000;

/** A saved On/Off setting, handed to the editor before any file opens. */
function loadFlag(key: string, fallback: boolean, apply: (on: boolean) => void): boolean {
  const saved = localStorage.getItem(key);
  const on = saved === null ? fallback : saved === "true";
  apply(on);
  return on;
}

const isWhitespace = (v: unknown): v is Whitespace => v === "off" || v === "trailing" || v === "selection" || v === "all";

/** The saved whitespace setting, handed to the editor before any file opens. */
function loadWhitespace(): Whitespace {
  const saved = localStorage.getItem(WHITESPACE_KEY);
  const w = isWhitespace(saved) ? saved : "selection";
  setWhitespace(w);
  return w;
}

/** The saved indent defaults for code files, handed to the editor before any file opens. */
function loadIndentDefaults(): IndentDefaults {
  let d: IndentDefaults = { tabs: false, size: 4, detect: true };
  try {
    const saved = JSON.parse(localStorage.getItem(INDENT_KEY) ?? "{}");
    d = {
      tabs: saved.tabs === true,
      size: INDENT_SIZES.includes(saved.size) ? saved.size : 4,
      detect: saved.detect !== false,
    };
  } catch {}
  setIndentDefaults(d);
  return d;
}
/** Also read in app.html, before the first paint. */
const ACCENT_KEY = "jotsy.accent";

class AppStore {
  // Vault
  tree = $state<Entry[]>([]);
  expanded = $state<Record<string, boolean>>({});
  selectedPath = $state<string | null>(null);
  /** Extra rows picked with Shift+click; empty means just `selectedPath`. */
  multiSelected = $state<string[]>([]);
  /** A sidebar drag in progress: what is dragged, where the pointer is, and the folder it would land in. */
  drag = $state<{ paths: string[]; x: number; y: number; target: string | null } | null>(null);
  /** Folder that files dragged in from Explorer would be copied to; null when there is no such drag. */
  private fileTarget = $state<string | null>(null);
  private expandTimer: ReturnType<typeof setTimeout> | undefined;
  renamingPath = $state<string | null>(null);
  /** The tab whose name is being edited in the tab itself (Rename… in its menu). */
  renamingTab = $state<string | null>(null);
  sortAsc = $state(true);
  autoReveal = $state(localStorage.getItem("jotsy.autoReveal") !== "false");
  error = $state<string | null>(null);

  // Sidebar
  sidebarOpen = $state(true);
  sidebarWidth = $state(clampSidebar(Number(localStorage.getItem("jotsy.sidebarWidth")) || SIDEBAR_DEFAULT));
  /** Share of the editor area taken by the right-hand split pane. */
  splitRatio = $state(clampSplit(Number(localStorage.getItem("jotsy.splitRatio")) || SPLIT_DEFAULT));
  sidebarMode = $state<"files" | "search">("files");
  searchQuery = $state("");
  searchHits = $state<SearchHit[]>([]);

  // Tabs and history
  tabs = $state<string[]>([]);
  active = $state<string | null>(null);
  private back: string[] = [];
  private fwd: string[] = [];
  canBack = $state(false);
  canFwd = $state(false);

  // Split pane ("Open to the right"): its own tabs; the pane closes with its last tab.
  splitTabs = $state<string[]>([]);
  /** The split pane's active tab; null when the pane is closed. */
  splitPath = $state<string | null>(null);
  splitView: EditorView | null = null;
  /** Width of the split pane in px, so the top strip can line its tab group up with it. */
  splitWidth = $state(0);
  /** Editor state (cursor, undo) of split tabs that aren't shown right now. */
  private splitStates = new Map<string, EditorState>();

  // Editor status
  saveStatus = $state<SaveStatus>("saved");
  cursor = $state({ line: 1, col: 1 });
  /** The active code file's indent, for the status bar; null for a note. */
  indent = $state<Indent | null>(null);
  /** How the active code file is stored (encoding, line endings); null for a note or while loading. */
  format = $state<FileFormat | null>(null);
  /** What code files indent with unless they say otherwise (Settings → Editor). */
  indentDefaults = $state(loadIndentDefaults());
  /** Which whitespace code files show (Settings → Editor, or the hotkey). */
  whitespace = $state(loadWhitespace());
  /** Code files show line numbers (Settings → Editor, or the hotkey). */
  lineNumbers = $state(loadFlag(LINE_NUMBERS_KEY, true, setNumbersDefault));
  /** Long lines in code files wrap (Settings → Editor, or the hotkey). Notes always wrap. */
  wrapCode = $state(loadFlag(WRAP_KEY, false, setWrapDefault));
  /** Code files show indent guides (Settings → Editor). */
  indentGuides = $state(loadFlag(GUIDES_KEY, true, setGuidesDefault));
  minimap = $state(loadFlag(MINIMAP_KEY, true, setMinimapDefault));
  /** Suggestions in code files open while typing, not only on Ctrl+Space (Settings → Editor). */
  suggest = $state(loadFlag(SUGGEST_KEY, true, setSuggestWhileTyping));
  /** Trim trailing whitespace in code files on Ctrl+S and when leaving them (Settings → Editor). */
  trimOnSave = $state(localStorage.getItem(TRIM_KEY) === "true");
  /** How code files end, seen to at the same moments as trimming (Settings → Editor). */
  finalNewline = $state<FinalNewline>(
    FINAL_NEWLINES.find((m) => m === localStorage.getItem(FINAL_NEWLINE_KEY)) ?? "off",
  );
  /** Follow .editorconfig files in code files' folders (Settings → Editor). */
  useEditorConfig = $state(localStorage.getItem(EDITORCONFIG_KEY) !== "false");
  /** What .editorconfig says about the active code file; null when nothing. */
  rulesNow = $state<EditorRules | null>(null);
  /** The active code file's indent comes from .editorconfig. */
  indentRuled = $state(false);
  done = $state({ done: 0, total: 0 });

  // Overlays
  menuOpen = $state(false);
  /** Images no note links to, as of the last check. Marks the menu button and its Clean item. */
  unusedImages = $state(0);
  settingsOpen = $state(false);
  aboutOpen = $state(false);
  /** Versions installed since the user last read What's new; the sidebar offers them. */
  unread = $state<VersionNotes[]>([]);
  /** What the open What's new dialog shows; null when it's closed. */
  whatsNew = $state<VersionNotes[] | null>(null);
  ctx = $state<ContextMenuState | null>(null);
  modal = $state<Modal | null>(null);
  theme = $state<Theme>((localStorage.getItem("jotsy.theme") as Theme) || "system");
  /** The accent color as #rrggbb. */
  accent = $state(localStorage.getItem(ACCENT_KEY) ?? DEFAULT_ACCENT);
  /** Editor fonts, sizes and line spacing (Settings → Appearance). */
  typography = $state<Typography>(loadTypography());
  /** A newer, signed version the updater found; null when there is none or the check failed. */
  update = $state<{ version: string; notes: string } | null>(null);
  /** Where the update is: found, being downloaded, downloaded and ready, or being installed. */
  updateStep = $state<"found" | "downloading" | "ready" | "installing">("found");
  /** The download's progress, 0 to 1; -1 when the size isn't known. */
  updateProgress = $state(0);
  updateMode = $state<UpdateMode>(
    isUpdateMode(localStorage.getItem(UPDATE_MODE_KEY)) ? (localStorage.getItem(UPDATE_MODE_KEY) as UpdateMode) : "ask",
  );
  private updateHandle: UpdateHandle | null = null;

  // Not reactive: editor documents and pending saves live outside Svelte.
  private docs = new Map<string, Doc>();
  private timers = new Map<string, ReturnType<typeof setTimeout>>();
  /** Writes in flight per note; a note being written isn't reloaded from disk. */
  private writing = new Map<string, number>();
  /** Notes whose last save failed: their edits are still only in memory, and flush retries them. */
  private failed = new Set<string>();
  /** Code files: their text on disk, as last read or written; null if the file isn't on disk. */
  /** Changing it redraws the file's change marks, which are worked out against it. */
  private savedText = new WatchedMap<string, string | null>((path) => {
    this.sizes.delete(path);
    if (!this.appending) this.refreshChangeMarks(path);
  });
  /** How many bytes on disk `savedText` is, where known: a followed file is read on from there. */
  private sizes = new Map<string, number>();
  /** While a followed file's new lines are taken in: both texts get them, so its change marks stay. */
  private appending = false;

  private refreshChangeMarks(path: string) {
    // Later: the saved text can change while an editor is in the middle of an update.
    queueMicrotask(() => {
      const effects = refreshChanges.of(null);
      if (this.view && this.active === path) this.view.dispatch({ effects });
      if (this.splitView && this.splitPath === path) this.splitView.dispatch({ effects });
    });
  }
  /** Code files with edits not saved yet: they're saved on Ctrl+S only. Marks their tabs. */
  unsaved = new SvelteSet<string>();
  /**
   * Code files checked each second for lines another app writes (logs): true while the view
   * follows them to the end, false while it stays where the user scrolled. .log files start in it.
   */
  following = new SvelteMap<string, boolean>();
  /** Lines added to a followed file since its view stopped following. */
  newLines = new SvelteMap<string, number>();
  /** What a file's stamp was when its text here was last read. */
  private stamps = new Map<string, string>();
  /** What each open file's stamp was when its text here was last known to match the disk. */
  private matched = new Map<string, string>();
  /** .log files the user stopped following: not followed again on their own. */
  private unfollowed = new Set<string>();
  private polling = false;
  private followedActive: string | null = null;
  /** Until then, scrolling is ours (to the end), not the user's. */
  private ownScrollUntil = 0;
  /** Backups of unsaved edits, written a moment after typing stops (main window only). */
  private backupTimers = new Map<string, ReturnType<typeof setTimeout>>();
  /** Code files whose unsaved edits have a backup on disk. */
  private backedUp = new Set<string>();
  /** .editorconfig rules of open code files that have any. */
  private rules = new Map<string, EditorRules>();
  view: EditorView | null = null;
  /** False in a note window ("Open in new window"): only the main window keeps the session. */
  private keepsSession = false;
  private sessionTimer: ReturnType<typeof setTimeout> | undefined;

  // ---------- Startup ----------

  async init() {
    this.applyTheme();
    applyTypography(this.typography);
    onTypographyChanged((t) => {
      this.typography = t;
      applyTypography(t);
      this.remeasure();
    });
    // Italics, Cyrillic etc. are separate files, each loaded when first shown.
    document.fonts?.addEventListener("loadingdone", () => this.remeasure());
    setLanguagePicker((options) => this.pick({ title: "Code language", placeholder: "Search languages", options }));
    setCalloutMenu((x, y, current, pick) => (this.ctx = { x, y, items: calloutTypeMenu(current, pick) }));
    matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => this.applyTheme());
    window.addEventListener("focus", () => this.reloadFromDisk());
    setInterval(() => void this.pollFollowed(), FOLLOW_POLL_MS);
    // Image links need the attachments folder before the first note renders.
    await loadAttachments().catch((e) => this.fail(e));
    await this.refreshTree();
    void this.checkUnusedImages();

    // A note window opened with "Open in new window" shows just that note.
    const note = new URLSearchParams(location.search).get("note");
    if (note) {
      this.sidebarOpen = false;
      await this.open(note);
      return;
    }
    await this.restoreSession();
    await api.onLaunched(() => void this.openLaunched()).catch((e) => this.fail(e));
    await this.openLaunched();
    void api.keepOutside([...this.tabs, ...this.splitTabs].filter(isExternal)).catch(() => {});
    this.keepsSession = true;
    // The session is written after this, so a first start has none yet.
    this.unread = unreadNotes(__APP_VERSION__, localStorage.getItem(SESSION_KEY) !== null);
    // Only the main window looks for updates: at start, then every few hours.
    void this.checkForUpdate();
    setInterval(() => void this.checkForUpdate(), UPDATE_CHECK_MS);
    // Any change to what's open is written a moment later.
    $effect.root(() => {
      $effect(() => {
        void [this.tabs, this.active, this.splitTabs, this.splitPath, this.sidebarOpen, JSON.stringify(this.expanded)];
        this.saveSessionSoon();
      });
    });
  }

  // ---------- Updates ----------
  // Nothing is installed without the user: "ask" waits for a click on the notice, "auto" (chosen
  // in Settings) downloads in the background and installs when Jotsy closes, "off" checks only
  // from Settings. The updater installs only files signed with Jotsy's key.

  /**
   * Looks for a newer version: at start, every few hours, and from Settings (`manual`), which
   * also shows a skipped version again. False when there was no answer (offline); what was
   * known before stays then.
   */
  async checkForUpdate(manual = false): Promise<boolean> {
    if (!manual && this.updateMode === "off") return true;
    // A download or install under way stays as it is.
    if (this.updateStep === "downloading" || this.updateStep === "installing") return true;
    let found: UpdateHandle | null;
    try {
      found = await api.checkUpdate();
    } catch {
      return false;
    }
    if (!found) {
      this.update = null;
      this.updateHandle = null;
      return true;
    }
    if (manual) localStorage.removeItem(SKIP_UPDATE_KEY);
    else if (localStorage.getItem(SKIP_UPDATE_KEY) === found.version) return true;
    // Already known, and maybe downloaded: keep that.
    if (this.update?.version === found.version && this.updateHandle) return true;
    this.updateHandle = found;
    this.update = { version: found.version, notes: found.notes };
    this.updateStep = "found";
    if (this.updateMode === "auto") void this.downloadUpdate();
    return true;
  }

  /** Downloads the update and checks its signature. False when that failed. */
  private async downloadUpdate(): Promise<boolean> {
    const handle = this.updateHandle;
    if (!handle) return false;
    if (this.updateStep === "ready") return true;
    this.updateStep = "downloading";
    this.updateProgress = 0;
    try {
      await handle.download((done, total) => (this.updateProgress = total ? Math.min(1, done / total) : -1));
      if (this.updateHandle !== handle) return false;
      this.updateStep = "ready";
      return true;
    } catch {
      if (this.updateHandle === handle) this.updateStep = "found";
      return false;
    }
  }

  /** The notice's click: download if needed, save everything as on close, install and restart. */
  async updateNow() {
    const handle = this.updateHandle;
    if (!handle || this.updateStep === "downloading" || this.updateStep === "installing") return;
    if (!(await this.downloadUpdate())) {
      this.fail("Couldn't download the update. Try again later.");
      return;
    }
    if (!(await this.readyToClose())) return;
    this.updateStep = "installing";
    try {
      await handle.install(true);
    } catch (e) {
      this.updateStep = "ready";
      this.fail(e);
    }
  }

  /** No notice for this version; the next one shows again, and so does Check for updates. */
  skipUpdate() {
    if (!this.update) return;
    localStorage.setItem(SKIP_UPDATE_KEY, this.update.version);
    this.update = null;
    this.updateHandle = null;
    this.updateStep = "found";
  }

  /** Opens What's new: the unread versions, or the running one again. */
  openWhatsNew() {
    this.aboutOpen = false;
    const current = VERSIONS.filter((v) => v.version === __APP_VERSION__);
    this.whatsNew = this.unread.length ? this.unread : current;
    this.unread = [];
    markNotesRead(__APP_VERSION__);
  }

  setUpdateMode(mode: UpdateMode) {
    this.updateMode = mode;
    localStorage.setItem(UPDATE_MODE_KEY, mode);
    if (mode === "off" && this.updateStep === "found") {
      this.update = null;
      this.updateHandle = null;
    }
    if (mode === "auto" && this.update && this.updateStep === "found") void this.downloadUpdate();
  }

  /**
   * The main window's close: everything saved as always, then, with updates set to install
   * automatically, the downloaded update installs while Jotsy is closed.
   */
  async readyToQuit(): Promise<boolean> {
    if (!(await this.readyToClose())) return false;
    const handle = this.updateHandle;
    if (this.keepsSession && this.updateMode === "auto" && this.updateStep === "ready" && handle) {
      this.updateStep = "installing";
      // Windows runs the installer and ends Jotsy here; it doesn't start again.
      await handle.install(false).catch(() => (this.updateStep = "ready"));
    }
    return true;
  }

  // ---------- Session ----------

  private cursorOf(path: string): number {
    const st =
      path === this.active && this.view
        ? this.view.state
        : path === this.splitPath && this.splitView
          ? this.splitView.state
          : (this.splitStates.get(path) ?? this.docs.get(path)?.state);
    return st?.selection.main.head ?? 0;
  }

  /** Writes what's open now; called shortly after changes and when the window closes. */
  saveSession() {
    if (!this.keepsSession) return;
    clearTimeout(this.sessionTimer);
    // Compare tabs aren't files: they don't come back after a restart.
    const tabs = this.tabs.filter((p) => !isDiskCopy(p));
    const splitTabs = this.splitTabs.filter((p) => !isDiskCopy(p));
    const open = [...new Set([...tabs, ...splitTabs])];
    const session: Session = {
      tabs,
      active: this.active,
      splitTabs,
      splitPath: isDiskCopy(this.splitPath) ? (splitTabs[0] ?? null) : this.splitPath,
      pinned: [...this.pinned].filter((p) => open.includes(p)),
      expanded: this.expanded,
      sidebarOpen: this.sidebarOpen,
      cursors: Object.fromEntries(open.map((p) => [p, this.cursorOf(p)])),
    };
    localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  }

  private saveSessionSoon() {
    if (!this.keepsSession) return;
    clearTimeout(this.sessionTimer);
    this.sessionTimer = setTimeout(() => this.saveSession(), 500);
  }

  /** Reopens the last session's tabs, split pane, folders and cursors. Notes gone since are skipped. */
  private async restoreSession() {
    let s: Partial<Session>;
    try {
      s = JSON.parse(localStorage.getItem(SESSION_KEY) ?? "{}");
    } catch {
      return;
    }
    if (s.expanded) this.expanded = s.expanded;
    if (typeof s.sidebarOpen === "boolean") this.sidebarOpen = s.sidebarOpen;
    const cursors = s.cursors ?? {};
    // Code files' edits that weren't saved when Jotsy closed come back unsaved, as they were.
    const kept = new Map((await api.unsavedFiles().catch(() => [])).map((u) => [u.path, u.text]));
    const load = async (path: string) => {
      if (this.docs.has(path)) return true;
      const disk = await this.readForDoc(path).catch(() => null);
      const edits = isCodePath(path) ? kept.get(path) : undefined;
      if (disk === null && edits === undefined) return false;
      const doc = this.loadDoc(path, disk?.text ?? "", disk?.size);
      if (edits !== undefined) {
        this.backedUp.add(path);
        if (disk === null) this.savedText.set(path, null);
        // Not undoable: undo can't go back past the start.
        doc.state = doc.state.update({ changes: { from: 0, to: doc.state.doc.length, insert: edits }, annotations: Transaction.addToHistory.of(false) }).state;
        this.markUnsaved(path, edits);
        // Again, now for the lines the file on disk doesn't have.
        this.restoreBookmarks(doc);
      }
      const at = Math.min(Math.max(cursors[path] ?? 0, 0), doc.state.doc.length);
      doc.state = doc.state.update({ selection: { anchor: at } }).state;
      return true;
    };
    const tabs: string[] = [];
    for (const p of s.tabs ?? []) if (await load(p)) tabs.push(p);
    for (const p of s.pinned ?? []) this.pinned.add(p);
    // Edits whose tab the session lost still get one.
    for (const p of kept.keys()) if (!tabs.includes(p) && !(s.splitTabs ?? []).includes(p) && (await load(p))) tabs.push(p);
    const splitTabs: string[] = [];
    for (const p of s.splitTabs ?? []) if (await load(p)) splitTabs.push(p);
    this.tabs = this.pinnedFirst(tabs);
    if (splitTabs.length) {
      this.splitTabs = this.pinnedFirst(splitTabs);
      this.splitPath = s.splitPath && splitTabs.includes(s.splitPath) ? s.splitPath : splitTabs[0];
    }
    const active = s.active && tabs.includes(s.active) ? s.active : tabs[0];
    if (active) this.activate(active);
  }

  async refreshTree() {
    try {
      this.tree = await api.listTree();
    } catch (e) {
      this.fail(e);
    }
  }

  // ---------- Tree helpers ----------

  find(path: string, list: Entry[] = this.tree): Entry | null {
    for (const e of list) {
      if (e.path === path) return e;
      if (e.is_dir) {
        const hit = this.find(path, e.children);
        if (hit) return hit;
      }
    }
    return null;
  }

  private allEntries(list: Entry[] = this.tree, out: Entry[] = []): Entry[] {
    for (const e of list) {
      out.push(e);
      if (e.is_dir) this.allEntries(e.children, out);
    }
    return out;
  }

  /** Folder that new notes and folders go into: the selected folder, the selected note's, or the root. */
  targetDir(): string {
    const sel = this.selectedPath;
    if (!sel) return "";
    const entry = this.find(sel);
    return entry?.is_dir ? entry.path : parentDir(sel);
  }

  private revealParents(path: string) {
    if (isExternal(path)) return;
    const parts = path.split("/");
    for (let i = 1; i < parts.length; i++) this.expanded[parts.slice(0, i).join("/")] = true;
  }

  /** Expands the folders of the active note (or of `path`) and scrolls its row into view. */
  revealActive(path: string | null = this.active) {
    if (!path || isExternal(path)) return;
    this.revealParents(path);
    requestAnimationFrame(() =>
      document.querySelector(`[data-path="${CSS.escape(path)}"]`)?.scrollIntoView({ block: "nearest" }),
    );
  }

  /** Moves keyboard focus to the files tree: the selected row, else the open note's, else the first. */
  focusTree() {
    this.sidebarOpen = true;
    this.sidebarMode = "files";
    const path = this.selectedPath ?? (this.active && !isExternal(this.active) ? this.active : null);
    if (path) this.revealParents(path);
    // Right after the tree re-renders, so keys pressed next already reach the row.
    void tick().then(() => {
      const row =
        (path && document.querySelector<HTMLElement>(`.sidebar .row[data-path="${CSS.escape(path)}"]`)) ||
        document.querySelector<HTMLElement>(".sidebar .row[data-path]");
      row?.focus();
      row?.scrollIntoView({ block: "nearest" });
    });
  }

  /** Back to the note being edited. */
  focusEditor() {
    this.view?.focus();
  }

  toggleAutoReveal() {
    this.autoReveal = !this.autoReveal;
    localStorage.setItem("jotsy.autoReveal", String(this.autoReveal));
    if (this.autoReveal) this.revealActive();
  }

  setSidebarWidth(w: number) {
    this.sidebarWidth = clampSidebar(w);
    localStorage.setItem("jotsy.sidebarWidth", String(this.sidebarWidth));
  }

  setSplitRatio(r: number) {
    this.splitRatio = clampSplit(r);
    localStorage.setItem("jotsy.splitRatio", String(this.splitRatio));
  }

  toggleFolder(path: string) {
    this.expanded[path] = !this.expanded[path];
  }

  get anyExpanded() {
    return Object.values(this.expanded).some(Boolean);
  }

  collapseAll() {
    this.expanded = {};
  }

  expandAll() {
    const next: Record<string, boolean> = {};
    for (const e of this.allEntries()) if (e.is_dir) next[e.path] = true;
    this.expanded = next;
  }

  // ---------- Create, rename ----------

  /** Creates a note in `dir` (default: the folder of the selection) and starts renaming it. */
  async newNote(dir?: string, opts: { newTab?: boolean; toRight?: boolean } = {}) {
    try {
      const path = await api.createNote(dir ?? this.targetDir());
      await this.refreshTree();
      this.revealParents(path);
      this.selectedPath = path;
      if (opts.toRight) await this.openToRight(path);
      else await this.open(path, { newTab: opts.newTab ?? true });
      this.renamingPath = path;
    } catch (e) {
      this.fail(e);
    }
  }

  async newFolder(dir?: string) {
    try {
      const path = await api.createFolder(dir ?? this.targetDir());
      await this.refreshTree();
      this.revealParents(path);
      this.selectedPath = path;
      this.renamingPath = path;
    } catch (e) {
      this.fail(e);
    }
  }

  async rename(path: string, newName: string) {
    // Enter renames and closes the field; the field's blur that follows must not rename again.
    // Escape also closes the field, so its blur doesn't rename either.
    if (this.renamingPath !== path) return;
    this.renamingPath = null;
    await this.renameFile(path, newName);
  }

  /** Same as rename, from the name field in a tab. */
  async renameTab(path: string, newName: string) {
    if (this.renamingTab !== path) return;
    this.renamingTab = null;
    await this.renameFile(path, newName);
  }

  private async renameFile(path: string, newName: string) {
    const name = newName.trim();
    if (!name || name === baseName(path) || name === displayName(path)) return;
    try {
      await this.flush();
      const next = await api.renameEntry(path, name);
      this.remapPaths(path, next);
      this.applyMode(path, next);
      this.reloadRules();
      await this.refreshTree();
      if (isExternal(next)) void this.loadRecent();
      else this.selectedPath = next;
    } catch (e) {
      this.fail(e);
    }
  }

  /** Re-keys tabs, documents, history and folder state after a rename or move. */
  private remapPaths(from: string, to: string) {
    const map = (p: string) => (p === from ? to : p.startsWith(from + "/") ? to + p.slice(from.length) : p);
    moveBookmarks(map);
    for (const [k, doc] of [...this.docs]) {
      const nk = map(k);
      if (nk !== k) {
        this.docs.delete(k);
        doc.ref.path = nk;
        this.docs.set(nk, doc);
      }
    }
    for (const [k, t] of [...this.timers]) {
      const nk = map(k);
      if (nk !== k) {
        this.timers.delete(k);
        this.timers.set(nk, t);
      }
    }
    for (const k of [...this.failed]) {
      const nk = map(k);
      if (nk !== k) {
        this.failed.delete(k);
        this.failed.add(nk);
      }
    }
    for (const [k, r] of [...this.rules]) {
      const nk = map(k);
      if (nk !== k) {
        this.rules.delete(k);
        this.rules.set(nk, r);
      }
    }
    for (const [k, text] of [...this.savedText]) {
      const nk = map(k);
      if (nk !== k) {
        this.savedText.delete(k);
        this.savedText.set(nk, text);
      }
    }
    for (const k of [...this.unsaved]) {
      const nk = map(k);
      if (nk !== k) {
        this.unsaved.delete(k);
        this.dropBackup(k);
        this.unsaved.add(nk);
        this.backupSoon(nk);
      }
    }
    this.tabs = this.tabs.map(map);
    for (const k of [...this.pinned]) {
      if (map(k) === k) continue;
      this.pinned.delete(k);
      this.pinned.add(map(k));
    }
    if (this.active) this.active = map(this.active);
    this.splitTabs = this.splitTabs.map(map);
    if (this.splitPath) this.splitPath = map(this.splitPath);
    for (const [k, st] of [...this.splitStates]) {
      const nk = map(k);
      if (nk !== k) {
        this.splitStates.delete(k);
        this.splitStates.set(nk, st);
      }
    }
    if (this.selectedPath) this.selectedPath = map(this.selectedPath);
    this.back = this.back.map(map);
    this.fwd = this.fwd.map(map);
    for (const k of Object.keys(this.expanded)) {
      const nk = map(k);
      if (nk !== k) {
        this.expanded[nk] = this.expanded[k];
        delete this.expanded[k];
      }
    }
  }

  // ---------- File operations (context menu) ----------

  async duplicate(path: string) {
    try {
      await this.flush();
      const copy = await api.copyEntry(path);
      await this.refreshTree();
      this.selectedPath = copy;
      if (!this.find(copy)?.is_dir) await this.open(copy, { newTab: true });
    } catch (e) {
      this.fail(e);
    }
  }

  async moveTo(path: string) {
    const isDir = !!this.find(path)?.is_dir;
    const current = parentDir(path);
    const options: PickOption[] = [{ value: "", label: "Vault root", hint: "/" }];
    for (const e of this.allEntries()) {
      if (!e.is_dir || e.path === current) continue;
      if (isDir && (e.path === path || e.path.startsWith(path + "/"))) continue;
      options.push({ value: e.path, label: e.name, hint: parentDir(e.path) || "/" });
    }
    if (current === "") options.shift();
    const dest = await this.pick({ title: isDir ? "Move folder to…" : "Move file to…", placeholder: "Type a folder name", options });
    if (dest === null) return;
    try {
      await this.flush();
      const next = await api.moveEntry(path, dest);
      this.remapPaths(path, next);
      this.reloadRules();
      await this.refreshTree();
      this.revealParents(next);
      this.selectedPath = next;
    } catch (e) {
      this.fail(e);
    }
  }

  /** Appends this note to another one, then moves the source to the Recycle Bin. */
  async mergeWith(src: string) {
    const options: PickOption[] = this.allEntries()
      .filter((e) => !e.is_dir && e.path !== src)
      .map((e) => ({ value: e.path, label: displayName(e.path), hint: parentDir(e.path) || "/" }));
    const target = await this.pick({ title: `Merge "${displayName(src)}" with…`, placeholder: "Type a note name", options });
    if (target === null) return;
    const ok = await this.confirm({
      title: "Merge notes",
      body: `"${displayName(src)}" will be added to the end of "${displayName(target)}", then moved to the Recycle Bin.`,
      confirmLabel: "Merge",
    });
    if (!ok) return;
    try {
      await this.flush();
      const srcText = this.docText(src) ?? (await api.readNote(src));
      const targetText = this.docText(target) ?? (await api.readNote(target));
      const merged = targetText.replace(/\n*$/, "") + "\n\n" + srcText;
      await api.writeNote(target, merged);
      if (this.savedText.has(target)) this.savedText.set(target, merged);
      this.replaceDoc(target, merged);
      await this.forget(src);
      await api.deleteEntry(src);
      await this.refreshTree();
      await this.open(target);
    } catch (e) {
      this.fail(e);
    }
  }

  // ---------- Multi-selection and drag ----------

  isSelected(path: string): boolean {
    // A block of picked rows shows alone, so it's clear what Delete or a drag will act on.
    if (this.multiSelected.length > 1) return this.multiSelected.includes(path);
    // The notes of the active tabs stay highlighted, also while a folder is selected.
    return path === this.selectedPath || path === this.active || path === this.splitPath;
  }

  /** The rows an action applies to: the Shift+click selection if `path` is in it, else just `path`. */
  selectionFor(path: string): string[] {
    return this.multiSelected.length > 1 && this.multiSelected.includes(path) ? [...this.multiSelected] : [path];
  }

  /** Drops paths that sit inside another listed folder; moving the folder moves them too. */
  private topLevel(paths: string[]): string[] {
    return paths.filter((p) => !paths.some((q) => q !== p && p.startsWith(q + "/")));
  }

  /** Whether `paths` can be dropped into folder `dest` ("" is the vault root). */
  canMoveInto(paths: string[], dest: string): boolean {
    const list = this.topLevel(paths);
    if (list.some((p) => dest === p || dest.startsWith(p + "/"))) return false;
    return list.some((p) => parentDir(p) !== dest);
  }

  /** The folder to highlight: where the current drag would land. */
  get dropTarget(): string | null {
    return this.drag ? this.drag.target : this.fileTarget;
  }

  /** Updates the drop target while dragging; hovering a closed folder opens it after a moment. */
  setDropTarget(target: string | null) {
    if (!this.drag || this.drag.target === target) return;
    this.drag.target = target;
    this.expandSoon(target);
  }

  /** The same for files dragged in from Explorer; null once they leave or are dropped. */
  setFileTarget(target: string | null) {
    if (this.fileTarget === target) return;
    this.fileTarget = target;
    this.expandSoon(target);
  }

  private expandSoon(target: string | null) {
    clearTimeout(this.expandTimer);
    if (target && !this.expanded[target]) {
      this.expandTimer = setTimeout(() => {
        if (this.dropTarget === target) this.expanded[target] = true;
      }, 700);
    }
  }

  endDrag() {
    clearTimeout(this.expandTimer);
    this.drag = null;
  }

  async moveEntries(paths: string[], dest: string) {
    if (!this.canMoveInto(paths, dest)) return;
    const list = this.topLevel(paths).filter((p) => parentDir(p) !== dest);
    try {
      await this.flush();
      const moved: string[] = [];
      for (const p of list) {
        const next = await api.moveEntry(p, dest);
        this.remapPaths(p, next);
        moved.push(next);
      }
      await this.refreshTree();
      if (dest) this.revealParents(dest + "/x");
      this.selectedPath = moved[moved.length - 1] ?? null;
      this.multiSelected = moved.length > 1 ? moved : [];
    } catch (e) {
      this.fail(e);
    }
  }

  /** "Move N items to…" for a Shift+click selection. */
  async moveManyTo(paths: string[]) {
    const list = this.topLevel(paths);
    const options: PickOption[] = [{ value: "", label: "Vault root", hint: "/" }];
    for (const e of this.allEntries()) {
      if (e.is_dir && this.canMoveInto(list, e.path)) options.push({ value: e.path, label: e.name, hint: parentDir(e.path) || "/" });
    }
    if (!this.canMoveInto(list, "")) options.shift();
    const dest = await this.pick({ title: `Move ${list.length} items to…`, placeholder: "Type a folder name", options });
    if (dest !== null) await this.moveEntries(list, dest);
  }

  async removeMany(paths: string[]) {
    const list = this.topLevel(paths);
    if (list.length === 1) return this.remove(list[0]);
    const ok = await this.confirm({
      title: `Delete ${list.length} items`,
      body: `${list.length} items, including everything inside selected folders, will be moved to the Recycle Bin.`,
      confirmLabel: "Delete",
      danger: true,
    });
    if (!ok) return;
    try {
      for (const p of list) {
        await this.forget(p);
        await api.deleteEntry(p);
      }
      this.multiSelected = [];
      this.selectedPath = null;
      await this.refreshTree();
    } catch (e) {
      this.fail(e);
    }
  }

  async remove(path: string) {
    const isDir = !!this.find(path)?.is_dir;
    const ok = await this.confirm({
      title: isDir ? "Delete folder" : "Delete note",
      body: `"${isDir ? baseName(path) : displayName(path)}"${isDir ? " and everything in it" : ""} will be moved to the Recycle Bin.`,
      confirmLabel: "Delete",
      danger: true,
    });
    if (!ok) return;
    try {
      await this.forget(path);
      await api.deleteEntry(path);
      if (this.selectedPath === path) this.selectedPath = null;
      await this.refreshTree();
    } catch (e) {
      this.fail(e);
    }
  }

  async copyPath(path: string, absolute: boolean) {
    try {
      await copyText(absolute ? await api.absolutePath(path) : path.replace(/^ext:/, ""));
    } catch (e) {
      this.fail(e);
    }
  }

  async reveal(path: string) {
    try {
      await api.revealInExplorer(path);
    } catch (e) {
      this.fail(e);
    }
  }

  /** Closes every tab and pane showing `path` or anything inside it, without saving. */
  private async forget(path: string) {
    const hit = (p: string) => p === path || p.startsWith(path + "/");
    for (const p of [...this.tabs]) if (hit(p)) await this.close(p, { save: false });
    for (const p of [...this.splitTabs]) if (hit(p)) await this.closeSplitTab(p, { save: false });
    for (const p of [...this.timers.keys()]) if (hit(p)) {
      clearTimeout(this.timers.get(p));
      this.timers.delete(p);
    }
    for (const p of [...this.failed]) if (hit(p)) this.failed.delete(p);
    for (const p of [...this.savedText.keys()]) if (hit(p)) this.forgetUnsaved(p);
    for (const p of [...this.rules.keys()]) if (hit(p)) this.rules.delete(p);
    for (const p of [...this.docs.keys()]) if (hit(p)) this.docs.delete(p);
    this.back = this.back.filter((p) => !hit(p));
    this.fwd = this.fwd.filter((p) => !hit(p));
    this.syncHistory();
  }

  // ---------- Files outside the structure ----------

  // ---------- Compare ----------

  /**
   * Two files compared in the split view: `a` in the main pane, `b` in the split pane, each
   * marking its side of the differences. Shown while both are the panes' front tabs.
   */
  diff = $state<{ a: string; b: string } | null>(null);
  /** The changed stretches, while the comparison is shown. */
  diffChunks = $state<DiffChunk[]>([]);
  private diffTimer: ReturnType<typeof setTimeout> | undefined;
  private scrollSynced = new WeakSet<HTMLElement>();
  private syncingScroll = false;

  /** Whether the comparison is on screen: its files are the two panes' front tabs. */
  get diffShown(): boolean {
    const d = this.diff;
    return !!d && this.active === d.a && this.splitPath === d.b;
  }

  /** Compares an open file with another open tab: this one on the left, the other in the split pane. */
  async compareWith(path: string) {
    const others = [...new Set([...this.tabs, ...this.splitTabs])].filter((p) => p !== path && this.docs.has(p) && !isDiskCopy(p));
    if (!others.length) return this.fail("Open another file in a tab to compare with.");
    const picked = await this.pick({
      title: `Compare "${displayName(path)}" with`,
      placeholder: "Search open tabs",
      options: others.map((p) => ({ value: p, label: displayName(p), hint: isExternal(p) ? folderHint(p.slice(4)) : undefined })),
    });
    if (picked) await this.startDiff(path, picked);
  }

  /** Compares a code file's unsaved edits (left) with the file as it is on disk (right, read-only). */
  async compareWithDisk(path: string) {
    const disk = this.savedText.get(path);
    if (typeof disk !== "string") return;
    const id = DISK_PREFIX + path;
    // A fresh copy each time: what's on disk may have changed.
    if (this.splitTabs.includes(id)) await this.closeSplitTab(id, { save: false });
    this.docs.delete(id);
    this.loadDoc(id, disk);
    await this.startDiff(path, id);
  }

  private async startDiff(a: string, b: string) {
    if (this.splitTabs.includes(a) && !this.tabs.includes(a)) await this.closeSplitTab(a);
    if (this.active !== a && !(await this.open(a))) return;
    // The right side leaves the main pane, so the two can sit next to each other.
    if (this.tabs.includes(b) && b !== a) await this.close(b);
    await this.openToRight(b);
    this.endDiff();
    this.diff = { a, b };
    this.refreshDiffSoon(0);
  }

  /** Stops comparing: the marks and gaps go, both files stay open. */
  endDiff() {
    const d = this.diff;
    this.diff = null;
    this.diffChunks = [];
    if (!d) return;
    const clear = setDiff.of(null);
    for (const v of [this.view, this.splitView]) if (v && hasDiffMarks(v.state)) v.dispatch({ effects: clear });
    for (const p of [d.a, d.b]) {
      const doc = this.docs.get(p);
      if (doc && hasDiffMarks(doc.state)) doc.state = doc.state.update({ effects: clear }).state;
      const kept = this.splitStates.get(p);
      if (kept && hasDiffMarks(kept)) this.splitStates.set(p, kept.update({ effects: clear }).state);
    }
  }

  /** Works the comparison out again shortly (after typing, or a pane showing another tab). */
  private refreshDiffSoon(delay = 150) {
    if (!this.diff) return;
    clearTimeout(this.diffTimer);
    this.diffTimer = setTimeout(() => this.refreshDiff(), delay);
  }

  private refreshDiff() {
    const va = this.view;
    const vb = this.splitView;
    if (!this.diffShown || !va || !vb) {
      // One side is behind another tab: the panes show no marks until both are back.
      for (const v of [va, vb]) if (v && hasDiffMarks(v.state)) v.dispatch({ effects: setDiff.of(null) });
      this.diffChunks = [];
      return;
    }
    const r = compareDocs(va.state.doc, vb.state.doc);
    va.dispatch({ effects: setDiff.of(r.a) });
    vb.dispatch({ effects: setDiff.of(r.b) });
    this.diffChunks = r.chunks;
    for (const [from, to] of [[va, vb], [vb, va]]) {
      if (this.scrollSynced.has(from.scrollDOM)) continue;
      this.scrollSynced.add(from.scrollDOM);
      from.scrollDOM.addEventListener("scroll", () => this.syncScroll(from.scrollDOM));
    }
  }

  /** Scrolling one side of the comparison scrolls the other the same way. */
  private syncScroll(from: HTMLElement) {
    if (this.syncingScroll || !this.diffShown || !this.view || !this.splitView) return;
    const to = from === this.view.scrollDOM ? this.splitView.scrollDOM : this.view.scrollDOM;
    this.syncingScroll = true;
    to.scrollTop = from.scrollTop;
    to.scrollLeft = from.scrollLeft;
    requestAnimationFrame(() => (this.syncingScroll = false));
  }

  /** Moves to the next (or previous) change in the pane with focus, wrapping around. */
  stepDiff(next: boolean) {
    const chunks = this.diffChunks;
    const left = !this.splitView?.hasFocus;
    const view = left ? this.view : this.splitView;
    if (!chunks.length || !view) return;
    const at = (c: DiffChunk) => (left ? c.fromA : c.fromB);
    const head = view.state.selection.main.head;
    const line = view.state.doc.lineAt(head);
    const target = next
      ? (chunks.find((c) => at(c) > line.to) ?? chunks[0])
      : ([...chunks].reverse().find((c) => at(c) < line.from) ?? chunks[chunks.length - 1]);
    const pos = Math.min(at(target), view.state.doc.length);
    view.dispatch({ selection: { anchor: pos }, effects: EditorView.scrollIntoView(pos, { y: "center" }) });
    view.focus();
  }

  /** A split tab's name: a disk copy says so. */
  tabLabel(path: string): string {
    return isDiskCopy(path) ? `${displayName(path.slice(DISK_PREFIX.length))} · on disk` : displayName(path);
  }

  // ---------- Recent files ----------

  /** Outside files opened lately, newest first (absolute paths); read when the main menu opens. */
  recent = $state<string[]>([]);

  async loadRecent() {
    try {
      this.recent = await api.recentFiles();
    } catch {
      this.recent = [];
    }
  }

  async openRecent(abs: string) {
    try {
      await this.open(await api.openRecent(abs), { newTab: true });
    } catch (e) {
      this.fail(e);
      void this.loadRecent();
    }
  }

  /**
   * Ctrl+P: any file by name. Open tabs first, then recent files from outside the vault,
   * then every file in the vault.
   */
  async quickOpen() {
    await this.loadRecent();
    const RECENT = "\0recent:";
    // Files outside the vault are "ext:" plus their absolute path.
    const bare = (p: string) => (isExternal(p) ? p.slice(4) : p);
    const where = (p: string) => {
      const i = p.replace(/\\/g, "/").lastIndexOf("/");
      return i < 0 ? "" : /^[a-z]:|^\//i.test(p) ? folderHint(p) : p.slice(0, i);
    };
    const seen = new Set<string>();
    const options: PickOption[] = [];
    const add = (value: string, id: string) => {
      const path = bare(id);
      const key = path.replace(/\\/g, "/").toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      options.push({ value, label: fileName(path), hint: where(path) });
    };
    for (const p of [...this.tabs, ...(this.splitTabs ?? [])]) if (!isDiskCopy(p)) add(p, p);
    for (const abs of this.recent) add(RECENT + abs, abs);
    const walk = (entries: Entry[]) => {
      for (const e of entries) e.is_dir ? walk(e.children) : add(e.path, e.path);
    };
    walk(this.tree);
    const picked = await this.pick({ title: "Go to file", placeholder: "Type a file name", options });
    if (!picked) return;
    if (picked.startsWith(RECENT)) await this.openRecent(picked.slice(RECENT.length));
    else if (this.tabs.includes(picked)) await this.activate(picked);
    else await this.open(picked, { newTab: true });
  }

  /** "More recent files…": the whole list, searchable, with a way to clear it. */
  async pickRecent() {
    await this.loadRecent();
    const CLEAR = "\0clear";
    const picked = await this.pick({
      title: "Recent files",
      placeholder: "Search recent files",
      options: [
        ...this.recent.map((abs) => ({ value: abs, label: fileName(abs), hint: folderHint(abs) })),
        { value: CLEAR, label: "Clear recent files" },
      ],
    });
    if (picked === CLEAR) {
      await api.clearRecent().catch((e) => this.fail(e));
      this.recent = [];
    } else if (picked) await this.openRecent(picked);
  }

  async openFile() {
    try {
      const path = await api.pickOpenFile();
      if (!path) return;
      if (!isExternal(path)) await this.refreshTree();
      await this.open(path, { newTab: true });
    } catch (e) {
      this.fail(e);
    }
  }

  /**
   * Copies a note opened from outside the vault into the vault root. Its tabs go on with the copy,
   * cursor and undo included; the original stays as it is. Returns false if that failed.
   */
  async copyToVault(path: string): Promise<boolean> {
    try {
      // A waiting edit was made to the original. One it refused (read-only) goes to the copy only.
      if (!this.failed.has(path)) await this.flushOne(path);
      const text = this.docText(path);
      if (text === null) return false;
      const to = await api.copyToVault(path, text);
      this.remapPaths(path, to);
      // A file type the vault doesn't list becomes a .txt note.
      this.applyMode(path, to);
      void this.loadRules(to);
      this.failed.delete(to);
      clearTimeout(this.timers.get(to));
      this.timers.delete(to);
      // A code file's copy holds its edits: those are saved now.
      if (this.savedText.has(to)) {
        this.savedText.set(to, text);
        this.markUnsaved(to, text);
      }
      // Typed while the copy was being written.
      const now = this.docText(to);
      if (now !== null && now !== text) this.changed(to, now, true);
      else this.updateSaveStatus();
      await this.refreshTree();
      if (this.active === to) this.selectInTree(to);
      return true;
    } catch (e) {
      this.fail(e);
      return false;
    }
  }

  /** Puts every editor state of a file renamed `from` → `path` into the mode its new name calls for. */
  private applyMode(from: string, path: string) {
    if (!this.docs.has(path) || isMarkdownFile(from) === isMarkdownFile(path)) return;
    this.resetMode(path);
    this.syncKind(path);
  }

  private resetMode(path: string) {
    const doc = this.docs.get(path);
    const spec = (st: EditorState) => ({ effects: modeEffects(path, st.doc.toString()) });
    if (this.active === path && this.view) this.view.dispatch(spec(this.view.state));
    else if (doc) doc.state = doc.state.update(spec(doc.state)).state;
    if (this.splitPath === path && this.splitView) this.splitView.dispatch(spec(this.splitView.state));
    const kept = this.splitStates.get(path);
    if (kept) this.splitStates.set(path, kept.update(spec(kept)).state);
  }

  /** Goes up when a language is picked, so what shows a file's language is worked out again. */
  private languageChoice = $state(0);
  /** The file's language for the status bar. */
  languageName(path: string): string {
    void this.languageChoice;
    return fileKind(path);
  }

  /**
   * The active file's language, by name, "text" for plain text or null for the file name's own.
   * It goes for every file with that extension, now and later.
   */
  setFileLanguage(language: string | null) {
    if (!this.active || !isCodePath(this.active)) return;
    const name = baseName(this.active);
    chooseLanguage(name, language);
    this.languageChoice++;
    const scope = choiceScope(name);
    for (const path of new Set([...this.docs.keys(), ...this.splitStates.keys(), ...(this.splitPath ? [this.splitPath] : [])]))
      if (isCodePath(path) && choiceScope(baseName(path)) === scope) this.resetMode(path);
    this.view?.focus();
  }

  async pickFileLanguage() {
    const path = this.active;
    if (!path) return;
    const options = fileLanguageOptions(baseName(path));
    const language = await this.pick({ title: "File language", placeholder: "Search languages", options });
    if (language && this.active === path) this.setFileLanguage(language);
    this.view?.focus();
  }

  /** After a rename between note and code: a note saves itself, code waits for Ctrl+S. */
  private syncKind(path: string) {
    const text = this.docText(path);
    if (text === null) return;
    if (isCodePath(path) && !this.savedText.has(path)) {
      // It was saved as a note before the rename.
      this.savedText.set(path, text);
    } else if (!isCodePath(path) && this.savedText.has(path)) {
      const edited = this.unsaved.has(path);
      this.forgetUnsaved(path);
      if (edited) this.changed(path, text, true);
    }
  }

  /**
   * Asked before an image goes into a note. Images live in the vault, so a note outside it would
   * link to a file other apps can't find: such a note has to move into the vault first.
   */
  private async readyForImages(path: string): Promise<boolean> {
    if (!isExternal(path)) return true;
    const ok = await this.confirm({
      title: "Copy this note to the vault?",
      body: "Images are stored in the vault, so only notes in the vault can have them. The original file stays as it is.",
      confirmLabel: "Copy to vault",
    });
    return ok && this.copyToVault(path);
  }

  /** Vault folder a file dropped on `el` is copied to: the tree row's folder, else the root. */
  fileDropDir(el: Element | null): string {
    const path = el?.closest<HTMLElement>(".sidebar .row")?.dataset.path;
    if (!path) return "";
    return this.find(path)?.is_dir ? path : parentDir(path);
  }

  /** Shows notes dropped on the window or opened from Explorer, each in its own tab; the last one ends up active. */
  async openDropped({ paths, error }: DropResult) {
    this.menuOpen = this.settingsOpen = this.aboutOpen = false;
    this.whatsNew = null;
    this.ctx = null;
    if (paths.length) await this.refreshTree();
    for (const path of paths) {
      this.revealParents(path);
      await this.open(path, { newTab: true });
    }
    if (error) this.fail(error);
  }

  /** Opens the files Jotsy was started with from Explorer. */
  async openLaunched() {
    try {
      const paths = await api.takeLaunched();
      if (paths.length) await this.openDropped({ paths });
    } catch (e) {
      this.fail(e);
    }
  }

  async saveAs() {
    const from = this.active;
    if (!from) return;
    try {
      const to = await api.pickSavePath(baseName(from));
      if (!to || to === from) return;
      const text = this.docText(from) ?? "";
      await api.writeNote(to, text);
      if (!isExternal(to)) await this.refreshTree();
      await this.open(to, { newTab: true });
      // A code file's edits went to the new file; the original stays as it was on disk.
      this.forgetUnsaved(from);
      await this.close(from);
    } catch (e) {
      this.fail(e);
    }
  }

  /**
   * Saves pending edits before the window closes. Returns false if something couldn't be
   * saved and the user chose to keep the window open.
   */
  async readyToClose(): Promise<boolean> {
    this.saveSession();
    await this.flush();
    let kept = true;
    if (this.keepsSession) {
      // Unsaved code files come back as they are next time.
      const backups = await Promise.all([...this.unsaved].map((p) => this.backup(p)));
      kept = backups.every(Boolean);
    } else {
      // A note window keeps nothing, so it asks.
      for (const p of [...this.unsaved]) if (!(await this.settle(p, false))) return false;
    }
    if (this.failed.size === 0 && kept) return true;
    return this.confirm({
      title: "Close without saving?",
      body: "Some changes couldn't be saved. If you close now, they'll be lost.",
      confirmLabel: "Close anyway",
      danger: true,
    });
  }

  /**
   * Ctrl+S: saves the code file in the focused pane, and writes notes' pending edits now
   * (retrying any that failed). Notes save themselves anyway; code files only this way.
   */
  async saveNow() {
    const path = this.splitView?.hasFocus ? this.splitPath : this.active;
    if (path) await this.saveFile(path);
    await this.flush();
    this.updateSaveStatus();
  }

  /** Saves a code file, trimmed as Settings say. False if it wasn't saved (failed or cancelled). */
  async saveFile(path: string): Promise<boolean> {
    if (!this.savedText.has(path)) return true;
    // The line being typed on keeps its spaces: Ctrl+S may come mid-line.
    for (const [view, shown] of [[this.view, this.active], [this.splitView, this.splitPath]] as const)
      if (view && shown === path) this.autoTrim(view, path, true);
    if (!this.unsaved.has(path)) return true;
    return this.saveCode(path);
  }

  /** Writes a code file's text. Asks first if another app changed the file since Jotsy read it. */
  private async saveCode(path: string): Promise<boolean> {
    const text = this.docText(path);
    if (text === null) return true;
    const disk = await api.readNote(path).catch(() => null);
    if (disk !== null && disk !== this.savedText.get(path) && disk !== text) {
      const c = await this.choose({
        title: `"${displayName(path)}" changed on disk`,
        body: "Another app changed this file after Jotsy read it. Saving replaces those changes with yours.",
        choices: [
          { value: "load", label: "Load from disk" },
          { value: "save", label: "Save mine", primary: true },
        ],
      });
      if (c === "load") this.loadFromDisk(path, disk);
      if (c !== "save") return c === "load";
    }
    this.writing.set(path, (this.writing.get(path) ?? 0) + 1);
    this.updateSaveStatus();
    try {
      if (!(await this.writeRuled(path, text))) await api.writeNote(path, text);
      this.savedText.set(path, text);
      this.markUnsaved(path);
      // Rules changed: open code files follow them now.
      if (baseName(path) === ".editorconfig") this.reloadRules();
      return true;
    } catch (e) {
      this.fail(e);
      return false;
    } finally {
      const n = (this.writing.get(path) ?? 1) - 1;
      if (n > 0) this.writing.set(path, n);
      else this.writing.delete(path);
      this.updateSaveStatus();
    }
  }

  /**
   * Saves a code file with the line endings and encoding its .editorconfig asks for, when they
   * differ from the file's. False if they don't, or the text can't be stored that way.
   */
  private async writeRuled(path: string, text: string): Promise<boolean> {
    const r = this.rules.get(path);
    if (!r?.eol && !r?.charset) return false;
    const now = await api.fileFormat(path);
    const want: FileFormat = { encoding: r.charset?.encoding ?? now.encoding, bom: r.charset?.bom ?? now.bom, eol: r.eol ?? now.eol };
    if (sameEncoding(want, now) && want.eol === now.eol) return false;
    try {
      await api.setFileFormat(path, text, want);
    } catch (e) {
      this.fail(`Saved as it was, not as .editorconfig asks: ${e}`);
      return false;
    }
    if (this.active === path) this.format = want;
    return true;
  }

  /** Reads what .editorconfig says about a code file, and applies its indentation. */
  private async loadRules(path: string) {
    if (!isCodePath(path) || isDiskCopy(path)) return;
    let rules: EditorRules | null = null;
    if (this.useEditorConfig) {
      rules = await api.editorConfigFiles(path).then(rulesFor, () => null);
      if (!rules?.sources.length) rules = null;
    }
    // Closed meanwhile.
    if (!this.docs.has(path)) return;
    if (rules) this.rules.set(path, rules);
    else this.rules.delete(path);
    this.updatePath(path, (st) => ruleIndent(st, rules?.indent ?? null));
    if (this.active === path) {
      this.rulesNow = rules;
      if (this.view) this.indentRuled = indentSource(this.view.state) === "editorconfig";
    }
  }

  private reloadRules() {
    for (const p of this.docs.keys()) void this.loadRules(p);
  }

  /** Applies an effect to every editor state of `path`: its panes, its stored document, a kept split state. */
  private updatePath(path: string, effectFor: (st: EditorState) => StateEffect<unknown> | null) {
    const update = (st: EditorState) => {
      const effect = effectFor(st);
      return effect ? st.update({ effects: effect }).state : st;
    };
    const doc = this.docs.get(path);
    if (this.view && this.active === path) {
      const effect = effectFor(this.view.state);
      if (effect) this.view.dispatch({ effects: effect });
    } else if (doc) doc.state = update(doc.state);
    if (this.splitView && this.splitPath === path) {
      const effect = effectFor(this.splitView.state);
      if (effect) this.splitView.dispatch({ effects: effect });
    }
    const kept = this.splitStates.get(path);
    if (kept) this.splitStates.set(path, update(kept));
  }

  setUseEditorConfig(on: boolean) {
    this.useEditorConfig = on;
    localStorage.setItem(EDITORCONFIG_KEY, String(on));
    this.reloadRules();
  }

  /** Opens the nearest .editorconfig that sets something for the active code file. */
  async openEditorConfig() {
    const id = this.rulesNow?.sources[0];
    if (id) await this.open(id, { newTab: true });
  }

  /** Revert file: a code file's text goes back to what's on disk. Undo brings the edits back. */
  async revert(path: string) {
    try {
      this.loadFromDisk(path, await api.readNote(path));
    } catch (e) {
      this.fail(e);
    }
  }

  private loadFromDisk(path: string, disk: string) {
    this.savedText.set(path, disk);
    this.replaceDoc(path, disk);
    this.markUnsaved(path);
  }

  /**
   * Before a code file with unsaved edits leaves the last pane showing it: asks to save them.
   * False if the user cancelled, or the save failed. `stays`: another pane still shows it.
   */
  private async settle(path: string, stays: boolean): Promise<boolean> {
    if (!this.unsaved.has(path) || stays) return true;
    const c = await this.choose({
      title: `Save changes to "${displayName(path)}"?`,
      body: "If you don't save, your changes will be lost.",
      choices: [
        { value: "discard", label: "Don't save" },
        { value: "save", label: "Save", primary: true },
      ],
    });
    if (c === "save") return this.saveFile(path);
    if (c === "discard") this.forgetUnsaved(path, false);
    return c === "discard";
  }

  /** Brings a code file's unsaved mark, and its backup, up to date with its text. */
  private markUnsaved(path: string, doc: Text | string | null = this.docText(path)) {
    const saved = this.savedText.get(path);
    if (saved === undefined) return;
    // The length first: usually it tells, without making a string of the whole file on every key.
    if (doc !== null && (doc.length !== saved?.length || doc.toString() !== saved)) {
      this.unsaved.add(path);
      this.backupSoon(path);
    } else {
      this.unsaved.delete(path);
      this.dropBackup(path);
    }
  }

  /** Stops tracking a code file's edits; `all` also forgets its text on disk. */
  private forgetUnsaved(path: string, all = true) {
    if (all) this.savedText.delete(path);
    this.unsaved.delete(path);
    this.dropBackup(path);
  }

  private backupSoon(path: string) {
    if (!this.keepsSession) return;
    clearTimeout(this.backupTimers.get(path));
    this.backupTimers.set(path, setTimeout(() => void this.backup(path), BACKUP_DELAY_MS));
  }

  /** Writes a backup of a code file's unsaved edits. False if that failed. */
  private async backup(path: string): Promise<boolean> {
    clearTimeout(this.backupTimers.get(path));
    this.backupTimers.delete(path);
    const text = this.docText(path);
    if (!this.unsaved.has(path) || text === null) return true;
    try {
      await api.keepUnsaved(path, text);
      this.backedUp.add(path);
      // Saved or closed while the backup was written: it's stale now.
      if (!this.unsaved.has(path)) this.dropBackup(path);
      return true;
    } catch {
      return false;
    }
  }

  private dropBackup(path: string) {
    clearTimeout(this.backupTimers.get(path));
    this.backupTimers.delete(path);
    if (this.backedUp.delete(path)) void api.keepUnsaved(path, null).catch(() => {});
  }

  // ---------- Tabs ----------

  /** Reads a file about to be opened, noting its stamp so it isn't read again until it changes. */
  private async readForDoc(path: string) {
    const stamp = await api.fileStamp(path).catch(() => "");
    const file = await api.readFile(path);
    if (stamp) {
      this.stamps.set(path, stamp);
      this.matched.set(path, stamp);
    }
    return file;
  }

  private loadDoc(path: string, text: string, size?: number): Doc {
    if (isCodePath(path)) {
      this.savedText.set(path, text);
      if (size !== undefined) this.sizes.set(path, size);
    }
    const ref = { path };
    const doc: Doc = {
      ref,
      state: createState(text, {
        savedText: () => this.savedText.get(ref.path),
        onChange: (t, local) => this.changed(ref.path, t, local),
        onCursor: (line, col) => {
          if (this.active === ref.path) this.cursor = { line, col };
          this.saveSessionSoon();
        },
        onIndent: () => {
          if (this.active !== ref.path || !this.view) return;
          this.indent = indentIn(this.view.state);
          this.indentRuled = indentSource(this.view.state) === "editorconfig";
        },
        onTransactions: (trs) => this.mirror(ref.path, trs, "main"),
        onBookmarks: (lines, local) => this.bookmarked(ref.path, lines, local, "main"),
        onError: (e) => this.fail(e),
        beforeImages: () => this.readyForImages(ref.path),
        onLateImages: (names, pos) => this.linkLateImages(ref.path, names, pos),
      }, path),
    };
    this.docs.set(path, doc);
    this.restoreBookmarks(doc);
    void this.loadRules(path);
    return doc;
  }

  /**
   * Shows `path` in the main pane. By default it replaces the current tab;
   * `newTab` opens it next to the current one. An already open note is just activated.
   */
  async open(path: string, opts: { line?: number; fromHistory?: boolean; newTab?: boolean } = {}): Promise<boolean> {
    try {
      if (!this.docs.has(path)) {
        const { text, size } = await this.readForDoc(path);
        this.loadDoc(path, text, size);
      }
      if (!this.tabs.includes(path)) {
        const i = this.active ? this.tabs.indexOf(this.active) : -1;
        // A code file with unsaved edits keeps its tab.
        if (opts.newTab || i < 0 || this.unsaved.has(this.tabs[i]) || this.pinned.has(this.tabs[i])) {
          const at = this.newTabIndex(this.tabs, i);
          this.tabs = [...this.tabs.slice(0, at), path, ...this.tabs.slice(at)];
        } else {
          const replaced = this.tabs[i];
          this.tabs = this.tabs.map((p, j) => (j === i ? path : p));
          await this.release(replaced);
        }
      }
      if (!opts.fromHistory && this.active && this.active !== path) {
        this.back.push(this.active);
        this.fwd = [];
      }
      this.syncHistory();
      this.activate(path);
      if (opts.line) this.goToLine(opts.line);
      return true;
    } catch (e) {
      this.fail(e);
      return false;
    }
  }

  /** Drops a document that's no longer shown anywhere (after saving it). */
  private async release(path: string) {
    if (this.tabs.includes(path) || this.splitTabs.includes(path)) return;
    if (this.view && this.active === path) this.storeActive();
    await this.flushOne(path);
    this.dropDoc(path);
  }

  /** Forgets a document no pane shows, unless its edits couldn't be saved yet. */
  private dropDoc(path: string) {
    if (this.failed.has(path)) return;
    this.docs.delete(path);
    this.forgetUnsaved(path);
    this.rules.delete(path);
    this.stamps.delete(path);
    this.matched.delete(path);
  }

  private storeActive() {
    if (this.view && this.active && this.docs.has(this.active)) {
      this.docs.get(this.active)!.state = this.view.state;
    }
  }

  /** Makes the sidebar follow a tab that just became active. */
  private selectInTree(path: string) {
    if (isDiskCopy(path)) return;
    this.multiSelected = [];
    this.selectedPath = isExternal(path) ? null : path;
    if (this.autoReveal) this.revealActive(path);
  }

  private activate(path: string) {
    // Keep the outgoing tab's latest state (undo history, cursor) before switching.
    if (this.active !== path) this.storeActive();
    this.active = path;
    this.selectInTree(path);
    const st = this.docs.get(path)!.state;
    this.countDone(path, st.doc);
    const head = st.selection.main.head;
    const line = st.doc.lineAt(head);
    this.cursor = { line: line.number, col: head - line.from + 1 };
    this.indent = indentIn(st);
    this.indentRuled = indentSource(st) === "editorconfig";
    this.rulesNow = this.rules.get(path) ?? null;
    this.loadFormat(path);
    this.refreshDiffSoon(50);
    if (this.view) {
      this.view.setState(st);
      this.view.dispatch({ effects: EditorView.scrollIntoView(st.selection.main.head, { y: "nearest" }) });
      this.view.focus();
      syncFocus(this.view);
    }
  }

  attachView(view: EditorView) {
    this.view = view;
    view.scrollDOM.addEventListener("scroll", () => this.onScroll());
    if (this.active) {
      const st = this.docs.get(this.active)!.state;
      view.setState(st);
      // A restored note opens scrolled to where its cursor was.
      view.dispatch({ effects: EditorView.scrollIntoView(st.selection.main.head, { y: "center" }) });
      syncFocus(view);
    }
  }

  /** Closes a main pane tab, asking first if it holds unsaved code. False if that was cancelled. */
  async close(path: string, opts: { save?: boolean } = {}): Promise<boolean> {
    if (opts.save !== false && !(await this.settle(path, this.splitTabs.includes(path)))) return false;
    if (opts.save !== false) await this.flushOne(path);
    if (this.active === path) this.storeActive();
    const i = this.tabs.indexOf(path);
    this.tabs = this.tabs.filter((p) => p !== path);
    this.back = this.back.filter((p) => p !== path);
    this.fwd = this.fwd.filter((p) => p !== path);
    this.syncHistory();
    if (!this.splitTabs.includes(path)) {
      this.dropDoc(path);
      this.pinned.delete(path);
    }
    if (!isDiskCopy(path)) {
      this.closedTabs = [...this.closedTabs.filter((p) => p !== path), path].slice(-MAX_CLOSED_TABS);
    }
    if (this.diff?.a === path) this.endDiff();
    if (this.active === path) {
      const next = this.tabs[Math.min(i, this.tabs.length - 1)];
      if (next) this.activate(next);
      else {
        this.active = null;
        this.done = { done: 0, total: 0 };
        this.indent = null;
        this.format = null;
        this.rulesNow = null;
      }
    }
    return true;
  }

  /** Moves a tab to a new index (drag and drop), within its group: pinned tabs stay first. */
  moveTab(path: string, toIndex: number) {
    this.tabs = this.moveWithin(this.tabs, path, toIndex);
  }

  private moveWithin(list: string[], path: string, toIndex: number): string[] {
    const rest = list.filter((p) => p !== path);
    const pins = this.pinnedCount(rest);
    const [lo, hi] = this.pinned.has(path) ? [0, pins] : [pins, rest.length];
    const i = Math.max(lo, Math.min(toIndex, hi));
    return [...rest.slice(0, i), path, ...rest.slice(i)];
  }

  // ---------- Pinned tabs ----------

  /** Pinned tabs: first in their pane, kept when another file opens, not closed by Ctrl+W. */
  pinned = new SvelteSet<string>();

  isPinned(path: string): boolean {
    return this.pinned.has(path);
  }

  /** How many tabs at the start of `list` are pinned. */
  pinnedCount(list: string[]): number {
    return list.filter((p) => this.pinned.has(p)).length;
  }

  /** Pinned tabs first, each group in its own order. */
  private pinnedFirst(list: string[]): string[] {
    return [...list.filter((p) => this.pinned.has(p)), ...list.filter((p) => !this.pinned.has(p))];
  }

  /** Pins a tab (it goes to the end of the pinned ones) or unpins it (to the start of the rest). */
  togglePin(path: string) {
    if (this.pinned.has(path)) this.pinned.delete(path);
    else this.pinned.add(path);
    const place = (list: string[]) => {
      if (!list.includes(path)) return list;
      const rest = list.filter((p) => p !== path);
      const at = this.pinnedCount(rest);
      return [...rest.slice(0, at), path, ...rest.slice(at)];
    };
    this.tabs = place(this.tabs);
    this.splitTabs = place(this.splitTabs);
    this.saveSessionSoon();
  }

  /** A pane's index for a new tab: after `i`, but never among the pinned tabs before it ends. */
  private newTabIndex(list: string[], i: number): number {
    return Math.max(i < 0 ? list.length : i + 1, this.pinnedCount(list));
  }

  /** Ctrl+W: closes the main pane's active tab, unless it's pinned. */
  closeActiveTab() {
    if (this.active && !this.pinned.has(this.active)) void this.close(this.active);
  }

  // ---------- Closing several tabs ----------

  /**
   * Closes a pane's tabs that `which` picks, around `path` (the tab whose menu was used).
   * Pinned tabs stay. Stops if an unsaved file's question is cancelled.
   */
  async closeTabs(path: string, which: "others" | "right" | "saved" | "all", split = false) {
    const list = split ? this.splitTabs : this.tabs;
    const at = list.indexOf(path);
    const picked = list.filter((p, i) => {
      if (this.pinned.has(p)) return false;
      if (which === "others") return p !== path;
      if (which === "right") return i > at;
      if (which === "saved") return !this.unsaved.has(p);
      return true;
    });
    // The tab the menu was used on stays in front, if it stays.
    if (!split && which !== "all" && this.active !== path && !picked.includes(path) && this.tabs.includes(path)) await this.open(path);
    for (const p of picked) {
      const ok = split ? await this.closeSplitTab(p) : await this.close(p);
      if (!ok) return;
    }
  }

  /** Main pane tabs closed lately, newest last, for Ctrl+Shift+T. */
  private closedTabs: string[] = [];

  /** Ctrl+Shift+T: opens the main pane's most recently closed tab again. */
  async reopenClosed() {
    while (this.closedTabs.length) {
      const p = this.closedTabs.pop()!;
      if (this.tabs.includes(p)) continue;
      if (await this.open(p, { newTab: true })) return;
    }
  }

  /** A note that can't be opened any more (deleted, moved outside Jotsy) drops out of history. */
  async goBack() {
    const p = this.back.pop();
    if (!p) return;
    const from = this.active;
    if ((await this.open(p, { fromHistory: true })) && from && from !== p) this.fwd.push(from);
    this.syncHistory();
  }

  async goForward() {
    const p = this.fwd.pop();
    if (!p) return;
    const from = this.active;
    if ((await this.open(p, { fromHistory: true })) && from && from !== p) this.back.push(from);
    this.syncHistory();
  }

  private syncHistory() {
    this.canBack = this.back.length > 0;
    this.canFwd = this.fwd.length > 0;
  }

  /** Go to line: asks for "line" or "line:column" in the focused pane, and moves the cursor there. */
  async askGoToLine() {
    const view = this.splitView?.hasFocus ? this.splitView : this.view;
    if (!view || !this.active) return;
    const doc = view.state.doc;
    const answer = await this.ask({
      title: "Go to line",
      placeholder: `Line 1–${doc.lines}, or line:column`,
      value: "",
      confirmLabel: "Go",
    });
    const m = answer && /^\s*(\d+)\s*(?:[:,]\s*(\d+))?\s*$/.exec(answer);
    if (m) {
      const line = doc.line(Math.min(Math.max(Number(m[1]), 1), doc.lines));
      const at = Math.min(line.from + Math.max(Number(m[2] ?? 1), 1) - 1, line.to);
      view.dispatch({ selection: { anchor: at }, effects: EditorView.scrollIntoView(at, { y: "center" }) });
    }
    view.focus();
  }

  private goToLine(n: number) {
    const v = this.view;
    if (!v) return;
    const line = v.state.doc.line(Math.min(Math.max(n, 1), v.state.doc.lines));
    v.dispatch({ selection: { anchor: line.from, head: line.to }, scrollIntoView: true });
    v.focus();
  }

  // ---------- Split pane and windows ----------

  /** Opens `path` in the split pane as a new tab next to its active one (or activates it). */
  async openToRight(path: string) {
    try {
      this.storeActive();
      if (!this.docs.has(path)) {
        const { text, size } = await this.readForDoc(path);
        this.loadDoc(path, text, size);
      }
      if (!this.splitTabs.includes(path)) {
        const i = this.splitPath ? this.splitTabs.indexOf(this.splitPath) : -1;
        const at = this.newTabIndex(this.splitTabs, i);
        this.splitTabs = [...this.splitTabs.slice(0, at), path, ...this.splitTabs.slice(at)];
      }
      this.openSplitTab(path);
    } catch (e) {
      this.fail(e);
    }
  }

  openSplitTab(path: string) {
    if (!this.splitTabs.includes(path)) return;
    this.splitPath = path;
    this.selectInTree(path);
    this.refreshDiffSoon(50);
  }

  /** Closes a split tab; closing the last one closes the pane. */
  async closeSplitTab(path: string, opts: { save?: boolean } = {}): Promise<boolean> {
    const i = this.splitTabs.indexOf(path);
    if (i < 0) return true;
    if (opts.save !== false && !(await this.settle(path, this.tabs.includes(path)))) return false;
    if (this.diff?.b === path) this.endDiff();
    this.splitTabs = this.splitTabs.filter((p) => p !== path);
    this.splitStates.delete(path);
    if (this.splitTabs.length === 0) {
      this.splitPath = null;
      this.splitView = null;
      if (this.selectedPath === path && this.active) this.selectInTree(this.active);
    } else if (this.splitPath === path) {
      this.openSplitTab(this.splitTabs[Math.min(i, this.splitTabs.length - 1)]);
    }
    if (!this.tabs.includes(path)) {
      if (opts.save !== false) await this.flushOne(path);
      this.dropDoc(path);
      this.pinned.delete(path);
    }
    return true;
  }

  moveSplitTab(path: string, toIndex: number) {
    this.splitTabs = this.moveWithin(this.splitTabs, path, toIndex);
  }

  /** The split pane's editor state for `path`: the kept one (cursor, undo) unless the text changed meanwhile. */
  splitStateFor(path: string): EditorState {
    const kept = this.splitStates.get(path);
    if (kept && kept.doc.toString() === (this.docText(path) ?? "")) return kept;
    return this.splitState(path);
  }

  /** Keeps a split tab's editor state while another split tab is shown. */
  keepSplitState(path: string, state: EditorState) {
    if (this.splitTabs.includes(path)) this.splitStates.set(path, state);
  }

  /** Creates the split pane's own editor state for the shared document. */
  splitState(path: string): EditorState {
    const text = this.docText(path) ?? "";
    // The document's own ref, so this state follows its note to a new path too.
    const ref = this.docs.get(path)?.ref ?? { path };
    const st = createState(text, {
      savedText: () => this.savedText.get(ref.path),
      onChange: (t, local) => this.changed(ref.path, t, local),
      onCursor: () => {},
      onTransactions: (trs) => this.mirror(ref.path, trs, "split"),
      onBookmarks: (lines, local) => this.bookmarked(ref.path, lines, local, "split"),
      onError: (e) => this.fail(e),
      beforeImages: () => this.readyForImages(ref.path),
      onLateImages: (names, pos) => this.linkLateImages(ref.path, names, pos),
    }, path);
    const effect = ruleIndent(st, this.rules.get(path)?.indent ?? null);
    const effects: StateEffect<unknown>[] = [setBookmarks.of(savedBookmarks(path))];
    if (effect) effects.push(effect);
    return st.update({ effects }).state;
  }

  // ---------- Bookmarks ----------

  private restoreBookmarks(doc: Doc) {
    const lines = savedBookmarks(doc.ref.path);
    if (lines.length) doc.state = doc.state.update({ effects: setBookmarks.of(lines) }).state;
  }

  /** Keeps a file's bookmarks, and shows ones just set (`local`) in the other pane with the same file. */
  private bookmarked(path: string, lines: number[], local: boolean, from: "main" | "split") {
    if (!isDiskCopy(path)) saveBookmarks(path, lines);
    if (!local) return;
    const spec = { effects: setBookmarks.of(lines), annotations: syncAnnotation.of(true) };
    if (from === "split") {
      const doc = this.docs.get(path);
      if (this.active === path && this.view) this.view.dispatch(spec);
      else if (doc) doc.state = doc.state.update(spec).state;
      return;
    }
    if (this.splitPath === path && this.splitView) this.splitView.dispatch(spec);
    const kept = this.splitStates.get(path);
    if (kept) this.splitStates.set(path, kept.update(spec).state);
  }

  /** Closes the split pane; one at a time, as each may ask about unsaved edits. */
  async closeSplit() {
    for (const p of [...this.splitTabs]) if (!(await this.closeSplitTab(p))) return;
  }

  /** Copies edits between the main pane and the split pane when both show the same note. */
  private mirror(path: string, trs: readonly Transaction[], from: "main" | "split") {
    const apply = (view: EditorView) => {
      for (const tr of trs) view.dispatch({ changes: tr.changes, annotations: syncAnnotation.of(true) });
    };
    if (from === "main") {
      if (this.splitPath === path && this.splitView) apply(this.splitView);
    } else if (this.active === path && this.view) {
      apply(this.view);
    } else {
      const doc = this.docs.get(path);
      if (doc) for (const tr of trs) doc.state = doc.state.update({ changes: tr.changes, annotations: syncAnnotation.of(true) }).state;
    }
  }

  async openInNewWindow(path: string) {
    if (!isTauri) return;
    try {
      await this.flushOne(path);
      // The new window reads the file from disk.
      if (!(await this.saveFile(path))) return;
      const { WebviewWindow } = await import("@tauri-apps/api/webviewWindow");
      new WebviewWindow(`note-${Date.now()}`, {
        url: `/?note=${encodeURIComponent(path)}`,
        title: displayName(path),
        width: 760,
        height: 640,
        minWidth: 480,
        minHeight: 320,
        decorations: false,
        dragDropEnabled: false,
        visible: false,
      });
    } catch (e) {
      this.fail(e);
    }
  }

  // ---------- Documents ----------

  private docText(path: string): string | null {
    if (this.active === path && this.view) return this.view.state.doc.toString();
    const doc = this.docs.get(path);
    return doc ? doc.state.doc.toString() : null;
  }

  /** Replaces a loaded document's text (keeps undo history). */
  /** `fresh`: the old text was misread, so undo must not bring it back. */
  private replaceDoc(path: string, text: string, fresh = false) {
    const doc = this.docs.get(path);
    if (!doc) return;
    // Its own undo step, never merged with typing just before it.
    const annotations = [syncAnnotation.of(true), fresh ? Transaction.addToHistory.of(false) : isolateHistory.of("full")];
    const spec = (len: number) => ({ changes: { from: 0, to: len, insert: text }, annotations });
    if (this.active === path && this.view) this.view.dispatch(spec(this.view.state.doc.length));
    else doc.state = doc.state.update(spec(doc.state.doc.length)).state;
    if (this.splitPath === path && this.splitView) this.splitView.dispatch(spec(this.splitView.state.doc.length));
    if (this.active === path) this.done = progress(text);
  }

  // ---------- Following logs ----------

  /** Starts or stops following a code file's new lines; following jumps to the end. */
  setFollow(path: string, on: boolean) {
    this.unfollowed.delete(path);
    this.following.set(path, on);
    if (on) {
      this.newLines.delete(path);
      this.scrollToEnd(path);
      void this.pollFollowed();
    }
  }

  /** Stops checking the file for new lines at all (the editor menu's toggle). */
  unfollow(path: string) {
    this.following.delete(path);
    this.newLines.delete(path);
    this.stamps.delete(path);
    this.unfollowed.add(path);
  }

  /** Whether the main view shows its last line. */
  private atEnd(view: EditorView): boolean {
    const end = view.coordsAtPos(view.state.doc.length);
    return !!end && end.top < view.scrollDOM.getBoundingClientRect().bottom;
  }

  private scrollToEnd(path: string) {
    const view = this.active === path ? this.view : null;
    if (!view) return;
    this.ownScrollUntil = Date.now() + 400;
    view.dispatch({ effects: EditorView.scrollIntoView(view.state.doc.length, { y: "end" }) });
  }

  /** Scrolling up leaves the end: new lines then arrive without moving the view. Back at the end, it follows again. */
  private onScroll() {
    const path = this.active;
    const view = this.view;
    if (!path || !view || !this.following.has(path) || Date.now() < this.ownScrollUntil) return;
    const end = this.atEnd(view);
    if (end !== this.following.get(path)) this.following.set(path, end);
    if (end) this.newLines.delete(path);
  }

  /** Checks the shown followed files for changes, and takes in what was written. */
  private async pollFollowed() {
    if (this.polling || document.hidden) return;
    this.polling = true;
    try {
      const shown = [this.active, this.splitPath].filter((p): p is string => !!p && this.savedText.has(p) && !isDiskCopy(p));
      for (const path of shown) {
        // A .log file starts followed, scrolled to its end.
        if (!this.following.has(path) && !this.unfollowed.has(path) && /\.log$/i.test(path)) this.setFollow(path, true);
      }
      // A tab brought back to the front shows its end again if it follows.
      if (this.active !== this.followedActive) {
        this.followedActive = this.active;
        if (this.active && this.following.get(this.active)) this.scrollToEnd(this.active);
      }
      for (const path of shown) if (this.following.has(path)) await this.pollOne(path);
    } finally {
      this.polling = false;
    }
  }

  private async pollOne(path: string) {
    // Unsaved edits here: the window-focus check asks about them instead.
    if (this.unsaved.has(path)) return;
    try {
      const stamp = await api.fileStamp(path);
      if (!stamp || stamp === this.stamps.get(path)) return;
      const before = this.savedText.get(path);
      const size = this.sizes.get(path);
      // A big log: only its new lines.
      const more = before && size && size > BIG_FILE ? await api.readAppended(path, size, before.slice(-200).replace(/^[\udc00-\udfff]/, "")) : null;
      const whole = more ? null : await api.readFile(path);
      if (this.unsaved.has(path) || !this.docs.has(path) || !this.following.has(path)) return;
      // Saved or loaded again meanwhile.
      if (this.savedText.get(path) !== before) return;
      this.stamps.set(path, stamp);
      const old = before ?? "";
      if (more) {
        if (more.text) {
          this.appending = true;
          this.appendDoc(path, more.text);
          this.savedText.set(path, old + more.text);
          this.appending = false;
          if (this.following.get(path)) this.scrollToEnd(path);
          else this.newLines.set(path, (this.newLines.get(path) ?? 0) + countLines(more.text));
        }
        this.sizes.set(path, more.size);
        return;
      }
      const disk = whole!.text;
      if (disk === old) return void this.sizes.set(path, whole!.size);
      if (disk.startsWith(old)) this.appendDoc(path, disk.slice(old.length));
      else this.loadFromDisk(path, disk);
      this.savedText.set(path, disk);
      this.sizes.set(path, whole!.size);
      this.markUnsaved(path);
      const added = disk.startsWith(old) ? countLines(disk.slice(old.length)) : 0;
      if (this.following.get(path)) this.scrollToEnd(path);
      else if (added) this.newLines.set(path, (this.newLines.get(path) ?? 0) + added);
    } catch {
      // Gone or locked for a moment: tried again next second.
    }
  }

  /** Adds text another app wrote at the end of a file; not an undo step. */
  private appendDoc(path: string, text: string) {
    const doc = this.docs.get(path);
    if (!doc) return;
    const annotations = [syncAnnotation.of(true), Transaction.addToHistory.of(false), alreadySaved.of(this.appending)];
    const spec = (len: number) => ({ changes: { from: len, insert: text }, annotations });
    if (this.active === path && this.view) this.view.dispatch(spec(this.view.state.doc.length));
    else doc.state = doc.state.update(spec(doc.state.doc.length)).state;
    if (this.splitPath === path && this.splitView) this.splitView.dispatch(spec(this.splitView.state.doc.length));
  }

  /** Picks up edits made outside Jotsy (another window, OneDrive sync) when the window regains focus. */
  private async reloadFromDisk() {
    this.reloadRules();
    // A note with edits not yet on disk (waiting, being written, or failed) keeps its own text.
    const busy = (p: string) => this.timers.has(p) || this.writing.has(p) || this.failed.has(p);
    for (const path of [...this.docs.keys()]) {
      if (busy(path) || isDiskCopy(path)) continue;
      try {
        // Read only if it changed: a big file takes a while.
        const stamp = await api.fileStamp(path);
        if (stamp && stamp === this.matched.get(path)) continue;
        this.matched.delete(path);
        const disk = await api.readNote(path);
        // The user may have typed, or a save may have started, while the file was read.
        if (busy(path) || !this.docs.has(path)) continue;
        if (this.savedText.has(path)) await this.changedOnDisk(path, disk);
        else if (disk !== this.docText(path)) this.replaceDoc(path, disk);
        // Not when the user has yet to say which version to keep.
        if (stamp && disk === (this.savedText.has(path) ? this.savedText.get(path) : this.docText(path))) this.matched.set(path, stamp);
      } catch {
        // The file may have been moved or deleted; leave the open copy alone.
      }
    }
  }

  /**
   * A code file changed by another app: loaded as it is now, unless it has unsaved edits;
   * then the user picks. Keeping the edits asks no more about that version.
   */
  private async changedOnDisk(path: string, disk: string) {
    if (disk === this.savedText.get(path)) return;
    if (!this.unsaved.has(path) || disk === this.docText(path)) return this.loadFromDisk(path, disk);
    // Asked next time instead of closing what's open.
    if (this.modal) return;
    const c = await this.choose({
      title: `"${displayName(path)}" changed on disk`,
      body: "Another app changed this file while it had unsaved edits here. Load the new version, or keep editing yours?",
      choices: [
        { value: "load", label: "Load from disk" },
        { value: "keep", label: "Keep my edits", primary: true },
      ],
    });
    if (!this.savedText.has(path)) return;
    if (c === "load") this.loadFromDisk(path, disk);
    else if (c === "keep") {
      this.savedText.set(path, disk);
      this.markUnsaved(path);
    }
  }

  // ---------- Saving ----------

  /** `local` is false for text copied in (from the other split pane or from disk): nothing to save. */
  private changed(path: string, doc: Text | string, local: boolean) {
    if (this.diff && (path === this.diff.a || path === this.diff.b)) this.refreshDiffSoon();
    if (this.active === path) this.countDone(path, doc);
    // Code files wait for Ctrl+S.
    if (this.savedText.has(path)) return this.appending ? undefined : this.markUnsaved(path, doc);
    if (!local) return;
    this.saveStatus = "saving";
    clearTimeout(this.timers.get(path));
    this.timers.set(path, setTimeout(() => this.save(path, doc.toString()), SAVE_DELAY_MS));
  }

  /** Lines marked done are counted, and shown, only in notes. */
  private countDone(path: string, doc: Text | string) {
    if (!isCodePath(path)) this.done = progress(doc.toString());
  }

  private async save(path: string, doc: string) {
    this.timers.delete(path);
    this.writing.set(path, (this.writing.get(path) ?? 0) + 1);
    try {
      await api.writeNote(path, doc);
      this.failed.delete(path);
    } catch (e) {
      this.failed.add(path);
      this.fail(e);
    } finally {
      const n = (this.writing.get(path) ?? 1) - 1;
      if (n > 0) this.writing.set(path, n);
      else this.writing.delete(path);
      this.updateSaveStatus();
    }
  }

  private updateSaveStatus() {
    this.saveStatus = this.failed.size ? "error" : this.timers.size || this.writing.size ? "saving" : "saved";
  }

  /** Saves `path` now if it has an edit waiting or one that failed to save. */
  private async flushOne(path: string) {
    const t = this.timers.get(path);
    if (!t && !this.failed.has(path)) return;
    clearTimeout(t);
    const doc = this.docText(path);
    if (doc !== null) await this.save(path, doc);
    else {
      this.timers.delete(path);
      this.failed.delete(path);
      this.updateSaveStatus();
    }
  }

  async flush() {
    const paths = new Set([...this.timers.keys(), ...this.failed]);
    await Promise.all([...paths].map((p) => this.flushOne(p)));
  }

  /** Links images that finished saving after the editor had moved on from their note. */
  private async linkLateImages(path: string, names: string[], pos: number) {
    const view = this.active === path ? this.view : this.splitPath === path ? this.splitView : null;
    if (view) return insertImageLinks(view, names, pos);
    const doc = this.docs.get(path);
    if (doc) {
      doc.state = doc.state.update(imageLinksSpec(doc.state, names, pos)).state;
      this.changed(path, doc.state.doc, true);
      return;
    }
    // The note's tab was closed or replaced meanwhile; it was saved then, so link it on disk.
    try {
      const on = EditorState.create({ doc: await api.readNote(path) });
      await api.writeNote(path, on.update(imageLinksSpec(on, names, pos)).state.doc.toString());
    } catch (e) {
      this.fail(e);
    }
  }

  // ---------- Images ----------

  private unusedSeq = 0;

  /** Recounts the unused images. A failure keeps the last count: nobody asked for this check. */
  async checkUnusedImages() {
    const seq = ++this.unusedSeq;
    try {
      await this.flush();
      const names = await api.unusedAttachments();
      if (seq === this.unusedSeq) this.unusedImages = names.length;
    } catch {
      // Clean unused images reports the error when it's used.
    }
  }

  /** Moves images no note links to into the Recycle Bin, after asking. */
  async cleanUnusedImages() {
    try {
      // Links typed or deleted a moment ago must be on disk before the scan.
      await this.flush();
      const names = await api.unusedAttachments();
      this.unusedSeq++; // This count is newer than any check still running.
      this.unusedImages = names.length;
      if (!names.length) {
        this.fail("No unused images.");
        return;
      }
      const ok = await this.confirm({
        title: "Clean unused images",
        body:
          `${names.length} image${names.length === 1 ? "" : "s"} in the attachments folder ` +
          `${names.length === 1 ? "isn't" : "aren't"} linked from any note in the vault. Notes outside the vault are checked only while they're open. ` +
          `Move ${names.length === 1 ? "it" : "them"} to the Recycle Bin?`,
        confirmLabel: "Move to Recycle Bin",
        danger: true,
      });
      if (!ok) return;
      await api.trashAttachments(names).finally(() => this.checkUnusedImages());
    } catch (e) {
      this.fail(e);
    }
  }

  // ---------- Search ----------

  private searchSeq = 0;

  async runSearch(q: string) {
    this.searchQuery = q;
    // Only the latest query may set the results; a slower older one is dropped.
    const seq = ++this.searchSeq;
    try {
      // Search what's on disk, including edits still waiting for autosave.
      await this.flush();
      const hits = q.trim() ? await api.searchNotes(q) : [];
      if (seq === this.searchSeq) this.searchHits = hits;
    } catch (e) {
      this.fail(e);
    }
  }

  searchFor(text: string) {
    this.sidebarOpen = true;
    this.sidebarMode = "search";
    this.runSearch(text);
  }

  // ---------- Dialogs ----------

  confirm(o: { title: string; body: string; confirmLabel: string; danger?: boolean }): Promise<boolean> {
    this.closeModal(null);
    return new Promise((resolve) => {
      this.modal = { kind: "confirm", danger: false, ...o, resolve };
    });
  }

  /** A question answered by typing; null when cancelled. */
  ask(o: { title: string; placeholder: string; value: string; confirmLabel: string }): Promise<string | null> {
    this.closeModal(null);
    return new Promise((resolve) => {
      this.modal = { kind: "input", ...o, resolve };
    });
  }

  /** A question with its own buttons, plus Cancel (null). */
  choose(o: { title: string; body: string; choices: Choice[] }): Promise<string | null> {
    this.closeModal(null);
    return new Promise((resolve) => {
      this.modal = { kind: "choose", ...o, resolve };
    });
  }

  pick(o: { title: string; placeholder: string; options: PickOption[] }): Promise<string | null> {
    this.closeModal(null);
    return new Promise((resolve) => {
      this.modal = { kind: "pick", ...o, resolve };
    });
  }

  /** Asks for a shot number range for Insert > Shots list. */
  askShots(): Promise<ShotRange | null> {
    // A dialog already open is cancelled, so its caller isn't left waiting forever.
    this.closeModal(null);
    return new Promise((resolve) => {
      this.modal = { kind: "shots", resolve };
    });
  }

  /** Asks for a link's text and address, starting from the current ones. */
  editLink(link: LinkEdit): Promise<LinkEdit | null> {
    this.closeModal(null);
    return new Promise((resolve) => {
      this.modal = { kind: "link", ...link, resolve };
    });
  }

  closeModal(result: boolean | string | ShotRange | LinkEdit | null) {
    const m = this.modal;
    this.modal = null;
    if (!m) return;
    if (m.kind === "confirm") m.resolve(result === true);
    else if (m.kind === "shots") m.resolve(result && typeof result === "object" && "step" in result ? result : null);
    else if (m.kind === "link") m.resolve(result && typeof result === "object" && "url" in result ? result : null);
    else m.resolve(typeof result === "string" ? result : null);
  }

  // ---------- Indentation ----------

  /** Changes the indent defaults; open code files follow unless their indent was picked by hand. */
  setIndentDefaults(patch: Partial<IndentDefaults>) {
    this.indentDefaults = { ...this.indentDefaults, ...patch };
    localStorage.setItem(INDENT_KEY, JSON.stringify(this.indentDefaults));
    setIndentDefaults(this.indentDefaults);
    this.updateEditors(refreshIndent);
  }

  /** Applies `effectFor` to every editor state: shown, kept for a tab or for the split pane. */
  private updateEditors(effectFor: (st: EditorState) => StateEffect<unknown> | null) {
    const update = (st: EditorState) => {
      const effect = effectFor(st);
      return effect ? st.update({ effects: effect }).state : st;
    };
    for (const v of [this.view, this.splitView]) {
      const effect = v && effectFor(v.state);
      if (effect) v.dispatch({ effects: effect });
    }
    for (const [path, doc] of this.docs) if (path !== this.active) doc.state = update(doc.state);
    for (const [path, st] of this.splitStates) this.splitStates.set(path, update(st));
  }

  setLineNumbers(on: boolean) {
    this.lineNumbers = on;
    localStorage.setItem(LINE_NUMBERS_KEY, String(on));
    setNumbersDefault(on);
    this.updateEditors(refreshNumbers);
  }

  toggleLineNumbers() {
    this.setLineNumbers(!this.lineNumbers);
  }

  setWrapCode(on: boolean) {
    this.wrapCode = on;
    localStorage.setItem(WRAP_KEY, String(on));
    setWrapDefault(on);
    this.updateEditors(refreshWrap);
  }

  setMinimap(on: boolean) {
    this.minimap = on;
    localStorage.setItem(MINIMAP_KEY, String(on));
    setMinimapDefault(on);
    this.updateEditors(refreshMinimap);
  }

  setSuggest(on: boolean) {
    this.suggest = on;
    localStorage.setItem(SUGGEST_KEY, String(on));
    setSuggestWhileTyping(on);
  }

  setIndentGuides(on: boolean) {
    this.indentGuides = on;
    localStorage.setItem(GUIDES_KEY, String(on));
    setGuidesDefault(on);
    this.updateEditors(refreshGuides);
  }

  toggleWrapCode() {
    this.setWrapCode(!this.wrapCode);
  }

  /** Format JSON or Minify JSON from the menu; says what's wrong when the JSON isn't valid. */
  formatJson(view: EditorView, minify = false) {
    const problem = formatJson(view, minify);
    if (problem) this.fail(problem);
    view.focus();
  }

  /** Sets what code files show; picked in Settings unless `fromHotkey`. */
  setWhitespace(w: Whitespace, fromHotkey = false) {
    this.whitespace = w;
    localStorage.setItem(WHITESPACE_KEY, w);
    if (!fromHotkey) localStorage.removeItem(WHITESPACE_BACK_KEY);
    setWhitespace(w);
    this.updateEditors(refreshWhitespace);
  }

  /**
   * The hotkey: shows all whitespace, and the next press goes back to the setting. Always all,
   * so a press shows something even where Trailing would mark nothing.
   */
  toggleWhitespace() {
    if (this.whitespace !== "all") {
      localStorage.setItem(WHITESPACE_BACK_KEY, this.whitespace);
      this.setWhitespace("all", true);
    } else {
      const back = localStorage.getItem(WHITESPACE_BACK_KEY);
      this.setWhitespace(isWhitespace(back) && back !== "all" ? back : "selection", true);
    }
  }

  /**
   * Sets the active code file's indent. With `convert`, its existing indentation is rewritten
   * to match too, as one undo step.
   */
  setFileIndent(indent: Indent, convert = false) {
    const view = this.view;
    if (!view || !indentIn(view.state)) return;
    view.dispatch({ changes: convert ? reindent(view.state, indent) : [], effects: chooseIndent(indent) });
    // The text change reaches the split pane by itself; the indent doesn't.
    if (this.splitView && this.splitPath === this.active && indentIn(this.splitView.state)) {
      this.splitView.dispatch({ effects: chooseIndent(indent) });
    }
    view.focus();
  }

  // ---------- Trailing whitespace ----------

  setTrimOnSave(on: boolean) {
    this.trimOnSave = on;
    localStorage.setItem(TRIM_KEY, String(on));
  }

  setFinalNewline(mode: FinalNewline) {
    this.finalNewline = mode;
    localStorage.setItem(FINAL_NEWLINE_KEY, mode);
  }

  /**
   * Trims the code file in `view` and ends it with a line break, as the settings say;
   * `keepCursorLines` while the user may go on typing.
   */
  private autoTrim(view: EditorView | null, path: string, keepCursorLines = false) {
    if (!view) return;
    // .editorconfig overrides Settings; its "true" leaves Exactly one as it is.
    const r = this.rules.get(path);
    const newline: NewlineMode =
      r?.finalNewline === undefined ? this.finalNewline : !r.finalNewline ? "none" : this.finalNewline === "one" ? "one" : "add";
    const changes = cleanUp(view.state, { trim: r?.trim ?? this.trimOnSave, newline, keepCursorLines });
    if (changes) view.dispatch({ changes, userEvent: "delete.trim" });
  }

  /** The menu item and hotkey: trims every line of the code file in `view`, setting or not. */
  trimWhitespace(view = this.view) {
    if (!view) return;
    const changes = trimTrailing(view.state);
    if (changes.length) view.dispatch({ changes, userEvent: "delete.trim" });
    view.focus();
  }

  // ---------- File format ----------

  private loadFormat(path: string) {
    this.format = null;
    if (isMarkdownFile(path) || isDiskCopy(path)) return;
    api.fileFormat(path).then(
      (f) => {
        if (this.active === path) this.format = f;
      },
      (e) => this.fail(e),
    );
  }

  /**
   * Reopen with encoding: shows how the active file's text reads in each encoding, then reads
   * it again in the one picked. The file isn't changed; its edits are saved first.
   */
  async reopenWithEncoding() {
    const path = this.active;
    const now = this.format;
    if (!path || !now) return;
    await this.flushOne(path);
    if (this.failed.has(path)) {
      this.fail("Save or undo your edits first: they couldn't be saved in this encoding.");
      return;
    }
    try {
      const samples = await api.previewEncodings(path, REOPEN_CHOICES);
      // Readable ones first, in the menu's order; the current one says so.
      const options = [...samples.filter((s) => s.sample !== null), ...samples.filter((s) => s.sample === null)].map((s) => ({
        value: s.encoding,
        label: encodingLabel(s.encoding, false) + (sameEncoding({ encoding: s.encoding, bom: false }, { ...now, bom: false }) ? " (current)" : ""),
        hint: s.sample === null ? "Can't read this file" : s.sample || "No text",
      }));
      const encoding = await this.pick({ title: "Reopen with encoding", placeholder: "Search encodings", options });
      if (!encoding || this.active !== path) return;
      // Reading the file again replaces the edits: they're saved first, or dropped.
      if (!(await this.settle(path, false))) return;
      const text = await api.reopenWithEncoding(path, encoding);
      this.savedText.set(path, text);
      this.replaceDoc(path, text, true);
      this.format = await api.fileFormat(path);
    } catch (e) {
      this.fail(e);
    } finally {
      this.view?.focus();
    }
  }

  /**
   * Saves the active file stored as `format` from now on. Its edits go with it, so a save that
   * failed because the old encoding lacked a character succeeds this way.
   */
  async setFileFormat(format: FileFormat) {
    const path = this.active;
    const text = path && this.docText(path);
    if (!path || text === null) return;
    const pending = this.timers.has(path);
    clearTimeout(this.timers.get(path));
    this.timers.delete(path);
    this.writing.set(path, (this.writing.get(path) ?? 0) + 1);
    try {
      await api.setFileFormat(path, text, format);
      this.failed.delete(path);
      if (this.savedText.has(path)) {
        this.savedText.set(path, text);
        this.markUnsaved(path);
      }
      if (this.active === path) this.format = format;
    } catch (e) {
      this.fail(e);
      // Edits that were waiting still are: save them the old way, as before.
      const now = this.docText(path);
      if (pending && now !== null) this.changed(path, now, true);
    } finally {
      const n = (this.writing.get(path) ?? 1) - 1;
      if (n > 0) this.writing.set(path, n);
      else this.writing.delete(path);
      this.updateSaveStatus();
    }
    this.view?.focus();
  }

  // ---------- Theme ----------

  setTheme(t: Theme) {
    this.theme = t;
    localStorage.setItem("jotsy.theme", t);
    this.applyTheme();
  }

  private applyTheme() {
    const t =
      this.theme === "system" ? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light") : this.theme;
    document.documentElement.dataset.theme = t;
  }

  setAccent(color: string) {
    this.accent = color;
    localStorage.setItem(ACCENT_KEY, color);
    document.documentElement.style.setProperty("--accent", color);
  }

  // ---------- Fonts ----------

  setTypography(change: Partial<Typography>) {
    this.typography = { ...this.typography, ...change };
    saveTypography(this.typography);
    applyTypography(this.typography);
    this.remeasure();
  }

  /** CodeMirror doesn't notice a new font: setting the selection again redraws the cursor in its place. */
  private remeasure() {
    for (const v of [this.view, this.splitView])
      v?.dispatch({ selection: v.state.selection, annotations: Transaction.addToHistory.of(false) });
  }

  /**
   * Text one step larger (1) or smaller (-1), or at its default size (0): code's in a code file,
   * notes' in a note. Goes by the pane `at` is in, or else the focused one.
   */
  zoom(step: 1 | -1 | 0, at?: Node) {
    const split = at ? this.splitView?.dom.contains(at) : this.splitView?.hasFocus;
    const path = split ? this.splitPath : this.active;
    if (!path) return;
    const which = isCodePath(path) ? "codeSize" : "noteSize";
    const size = step ? stepSize(this.typography[which], step) : DEFAULT_TYPOGRAPHY[which];
    if (size !== this.typography[which]) this.setTypography({ [which]: size });
  }

  // ---------- Errors ----------

  fail(e: unknown) {
    this.error = typeof e === "string" ? e : e instanceof Error ? e.message : String(e);
    setTimeout(() => (this.error = null), 4000);
  }
}

export const app = new AppStore();
