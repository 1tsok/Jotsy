// Live preview. Lines the cursor or selection touches show raw
// Markdown; every other line is rendered: inline markup hidden, task markers as
// checkboxes, callouts as boxes, code blocks as panels, rules as lines.
// The text on disk never changes; this is display only.

import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import { deleteMarkupBackward } from "@codemirror/lang-markdown";
import {
  EditorSelection,
  EditorState,
  Prec,
  RangeSet,
  StateEffect,
  StateField,
  findClusterBreak,
  Transaction,
  type Extension,
  type Range,
  type RangeValue,
} from "@codemirror/state";
import { Decoration, EditorView, WidgetType, keymap, type DecorationSet } from "@codemirror/view";
import { SHOT_DONE_MARK } from "./notes";
import { HIGHLIGHT_COLORS, colorDot, type HighlightColor } from "./highlights";
import { attachmentName, imageSrc } from "./attachments";
import { LINK_RE, LinkWidget, VideoWidget, trimUrl, youtubeId } from "./links";
import { CodeLangWidget, FENCE_RE, languageLabel } from "./codelang";
import { TableWidget, isNestedTable, tableEvents, tableLines } from "./tables";

// ---------- Focus tracking ----------

// When the editor isn't focused, nothing counts as "being edited", so the whole note renders.
const setFocus = StateEffect.define<boolean>();
const focusField = StateField.define<boolean>({
  create: () => false,
  update(value, tr) {
    for (const e of tr.effects) if (e.is(setFocus)) value = e.value;
    return value;
  },
});
const focusTracker = EditorView.focusChangeEffect.of((_state, focusing) => setFocus.of(focusing));

/**
 * Brings a state swapped in with setState() up to date with the view's real focus. CodeMirror
 * only reports focus changes, so after Ctrl+Tab into an already focused editor the incoming
 * state would still think it is unfocused and keep the line being edited rendered.
 */
export function syncFocus(view: EditorView) {
  const value = view.state.field(focusField, false);
  if (value !== undefined && value !== view.hasFocus) view.dispatch({ effects: setFocus.of(view.hasFocus) });
}

// ---------- Widgets ----------

const hide = Decoration.replace({});
/**
 * Inline markup is always hidden, even on the line being edited: formatting is changed from
 * the menu, never by typing marks. The cursor steps over every hidden mark as one unit.
 */
const atomicMark = Decoration.replace({});
const shotDoneMark = Decoration.mark({ class: "cm-shot-done" });

/** Width of one list level in px: a checkbox or bullet (16) plus its gap (8). Also the tab width. */
export const INDENT_PX = 24;
/** Guide x inside a level: the center of the checkbox or bullet above it. */
const GUIDE_X = 7.5;

/** Nesting level from leading whitespace: a tab is one level, spaces count in fours. -1 for a blank line. */
function indentLevel(text: string): number {
  if (!text.trim()) return -1;
  const ws = text.match(/^[\t ]*/)![0];
  let level = 0;
  let spaces = 0;
  for (const ch of ws) {
    if (ch === "\t") {
      level++;
      spaces = 0;
    } else if (++spaces === 4) {
      level++;
      spaces = 0;
    }
  }
  return level;
}

const guideCache = new Map<number, Decoration>();
/** Line decoration drawing `level` vertical guides. */
function guideLine(level: number): Decoration {
  let deco = guideCache.get(level);
  if (!deco) {
    const stripe = "linear-gradient(var(--border-strong), var(--border-strong))";
    const style =
      `background-image:${Array(level).fill(stripe).join(",")};` +
      `background-position:${Array.from({ length: level }, (_, i) => `${i * INDENT_PX + GUIDE_X}px 0`).join(",")};` +
      "background-size:1px 100%;background-repeat:no-repeat";
    deco = Decoration.line({ attributes: { style } });
    guideCache.set(level, deco);
  }
  return deco;
}

/** Whether `pos` is inside a list item, by the Markdown parser. */
function inListItem(tree: ReturnType<typeof syntaxTree>, pos: number): boolean {
  for (let n: ReturnType<typeof syntaxTree>["topNode"] | null = tree.resolveInner(pos, 1); n; n = n.parent) {
    if (n.name === "ListItem") return true;
  }
  return false;
}

const hangCache = new Map<number, Decoration>();
/**
 * Line decoration for a hanging indent of `px`: wrapped lines start that far in, the first
 * line where it always did. Tab stops count from the padded edge, so tabs keep their width.
 */
function hangLine(px: number): Decoration {
  let deco = hangCache.get(px);
  if (!deco) {
    deco = Decoration.line({ attributes: { style: `padding-left:${px}px;text-indent:-${px}px` } });
    hangCache.set(px, deco);
  }
  return deco;
}

/** A numbered item's "1. ", as wide as a bullet. */
const numberMark = Decoration.mark({ class: "cm-number-mark" });

class BulletWidget extends WidgetType {
  eq() {
    return true;
  }
  toDOM() {
    const el = document.createElement("span");
    el.className = "cm-bullet";
    el.textContent = "•";
    return el;
  }
}
const bullet = Decoration.replace({ widget: new BulletWidget() });

class CheckboxWidget extends WidgetType {
  constructor(readonly checked: boolean) {
    super();
  }
  eq(other: CheckboxWidget) {
    return other.checked === this.checked;
  }
  toDOM(view: EditorView) {
    const box = document.createElement("input");
    box.type = "checkbox";
    box.className = "cm-task-box";
    box.checked = this.checked;
    box.setAttribute("aria-label", this.checked ? "Mark as not done" : "Mark as done");
    box.addEventListener("mousedown", (e) => e.preventDefault());
    box.addEventListener("click", (e) => {
      e.preventDefault();
      // The widget starts at the list marker; find the "[ ]" after it in the current text.
      const start = view.posAtDOM(box);
      const line = view.state.doc.lineAt(start);
      const i = line.text.indexOf("[", start - line.from);
      if (i < 0) return;
      const at = line.from + i + 1;
      view.dispatch({ changes: { from: at, to: at + 1, insert: this.checked ? " " : "x" }, userEvent: "input.toggle" });
    });
    return box;
  }
  ignoreEvent() {
    return true;
  }
}

// ---------- Images ----------

/** One image link: ![alt|width](url "title"). The url may be wrapped in <…>. */
export const IMAGE_RE = /!\[([^\]\n]*)\]\(\s*(<[^>\n]*>|[^\s)]+)(?:\s+"[^"\n]*")?\s*\)/g;
/** Size suffix in the alt text: "|300" or "|300x200" (only the width is used). */
const SIZE_RE = /\|\s*(\d+)(?:\s*x\s*\d+)?\s*$/;

export function imageWidth(alt: string): number | null {
  const m = alt.match(SIZE_RE);
  return m ? Number(m[1]) : null;
}

/** Sets (or with null removes) the width of the `nth` image link on the line at `pos`. */
export function setImageWidth(view: EditorView, pos: number, nth: number, width: number | null) {
  const line = view.state.doc.lineAt(pos);
  const m = [...line.text.matchAll(IMAGE_RE)][nth];
  if (!m) return;
  const alt = m[1].replace(SIZE_RE, "");
  const next = width === null ? alt : `${alt}|${Math.round(width)}`;
  const from = line.from + m.index! + 2;
  view.dispatch({ changes: { from, to: from + m[1].length, insert: next }, userEvent: "input.resize" });
}

/** Full-size view over the whole window; a click or Esc closes it. */
export function openImageViewer(src: string) {
  const back = document.createElement("div");
  back.className = "jotsy-image-viewer";
  const img = document.createElement("img");
  img.src = src;
  back.append(img);
  const close = () => {
    back.remove();
    window.removeEventListener("keydown", onKey, true);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  };
  back.addEventListener("click", close);
  window.addEventListener("keydown", onKey, true);
  document.body.append(back);
}

// ---------- Selected image ----------

/** The image picked by a click: the start of its line and which link on that line it is. */
type ImageRef = { line: number; nth: number };

export const selectImage = StateEffect.define<ImageRef | null>();

const selectedImage = StateField.define<ImageRef | null>({
  create: () => null,
  update(value, tr) {
    for (const e of tr.effects) if (e.is(selectImage)) return e.value;
    // Any cursor move or click into the text drops the image selection.
    // (Focus coming back restores the same selection; that alone keeps it.)
    if (tr.selection && !tr.selection.eq(tr.startState.selection)) return null;
    if (value && tr.docChanged) {
      const line = tr.changes.mapPos(value.line, 1);
      // Deleted along with its line, or the line was split: let it go.
      if (tr.state.doc.lineAt(line).from !== line) return null;
      return line === value.line ? value : { line, nth: value.nth };
    }
    return value;
  },
});

/** Range of the `nth` image link on the line starting at `lineFrom`, with its markup. */
function imageRange(state: EditorState, lineFrom: number, nth: number) {
  const line = state.doc.lineAt(lineFrom);
  const m = [...line.text.matchAll(IMAGE_RE)][nth];
  if (!m) return null;
  const from = line.from + m.index!;
  return { line, from, to: from + m[0].length, text: m[0] };
}

/**
 * Changes that delete an image link; its whole line goes too when nothing else is left on it,
 * so a removed or moved screenshot doesn't leave a blank line behind.
 */
function removeImageChanges(state: EditorState, r: NonNullable<ReturnType<typeof imageRange>>) {
  const rest = r.line.text.slice(0, r.from - r.line.from) + r.line.text.slice(r.to - r.line.from);
  if (rest.trim()) return { from: r.from, to: r.to };
  if (r.line.to < state.doc.length) return { from: r.line.from, to: r.line.to + 1 };
  if (r.line.from > 0) return { from: r.line.from - 1, to: r.line.to };
  return { from: r.line.from, to: r.line.to };
}

/**
 * Removes the `nth` image link on the line at `pos` (and the line, if that leaves it empty).
 * The file stays in the attachments folder: another note may use it, and Clean unused images
 * clears it out later.
 */
export function deleteImage(view: EditorView, pos: number, nth: number) {
  const r = imageRange(view.state, view.state.doc.lineAt(pos).from, nth);
  if (!r) return;
  view.dispatch({ changes: removeImageChanges(view.state, r), effects: selectImage.of(null), userEvent: "delete" });
}

/** Delete / Backspace removes the selected image's link; Escape just lets go of it. */
const imageKeys = Prec.highest(
  keymap.of([
    ...["Delete", "Backspace"].map((key) => ({
      key,
      run: (view: EditorView) => {
        const sel = view.state.field(selectedImage);
        const r = sel && imageRange(view.state, sel.line, sel.nth);
        if (!r) return false;
        view.dispatch({ changes: removeImageChanges(view.state, r), effects: selectImage.of(null), userEvent: "delete" });
        return true;
      },
    })),
    {
      key: "Escape",
      run: (view: EditorView) => {
        if (!view.state.field(selectedImage)) return false;
        view.dispatch({ effects: selectImage.of(null) });
        return true;
      },
    },
  ]),
);

/** A click anywhere in the text outside an image lets go of the selected one. */
const imageDeselect = EditorView.domEventHandlers({
  mousedown(e, view) {
    if (view.state.field(selectedImage) && !(e.target as HTMLElement).closest?.(".cm-image")) {
      view.dispatch({ effects: selectImage.of(null) });
    }
    return false;
  },
});

// ---------- Moving an image ----------

/** Where a dragged image would land: on a new line before or after `line`. */
type DropSpot = { line: number; place: "before" | "after"; y: number };

/**
 * The line under the pointer, from the rendered DOM rather than CodeMirror's height map,
 * which can lag behind images that have just loaded or changed size.
 */
function dropSpot(view: EditorView, _x: number, y: number): DropSpot | null {
  const rows = new Map<number, { top: number; bottom: number }>();
  for (const el of Array.from(view.contentDOM.children) as HTMLElement[]) {
    const rect = el.getBoundingClientRect();
    if (!rect.height) continue;
    let from: number;
    try {
      from = view.state.doc.lineAt(view.posAtDOM(el)).from;
    } catch {
      continue;
    }
    // A block widget under a line (an image shown while editing) counts as part of it.
    const row = rows.get(from);
    if (row) {
      row.top = Math.min(row.top, rect.top);
      row.bottom = Math.max(row.bottom, rect.bottom);
    } else rows.set(from, { top: rect.top, bottom: rect.bottom });
  }
  let best: { line: number; top: number; bottom: number } | null = null;
  let bestDist = Infinity;
  for (const [line, r] of rows) {
    const dist = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0;
    if (dist < bestDist) {
      best = { line, ...r };
      bestDist = dist;
    }
  }
  if (!best) return null;
  const before = y < (best.top + best.bottom) / 2;
  return { line: best.line, place: before ? "before" : "after", y: before ? best.top : best.bottom };
}

/** Moves image `src` (line start + nth) to `spot`, onto a line of its own, and keeps it selected. */
function moveImage(view: EditorView, src: ImageRef, spot: DropSpot) {
  const { state } = view;
  const r = imageRange(state, src.line, src.nth);
  if (!r) return;
  const target = state.doc.lineAt(spot.line);
  // Dropped back where it was: nothing to do.
  if (target.number === r.line.number) return;
  const neighbor =
    (spot.place === "before" && target.number === r.line.number + 1) ||
    (spot.place === "after" && target.number === r.line.number - 1);
  if (neighbor && !r.line.text.replace(r.text, "").trim()) return;

  const insert =
    spot.place === "before" ? { from: target.from, insert: r.text + "\n" } : { from: target.to, insert: "\n" + r.text };
  const changes = state.changes([removeImageChanges(state, r), insert]);
  // The new line's start, in the changed document.
  const at = spot.place === "after" ? changes.mapPos(target.to, 1) - r.text.length : changes.mapPos(target.from, -1);
  const doc = changes.apply(state.doc);
  const line = doc.lineAt(Math.max(0, Math.min(at, doc.length))).from;
  view.dispatch({ changes, effects: selectImage.of({ line, nth: 0 }), userEvent: "move.drop" });
}

/** Thin line showing where a dragged image will land. */
function showDropLine(view: EditorView, el: HTMLElement, spot: DropSpot | null) {
  if (!spot) return void (el.style.display = "none");
  const content = view.contentDOM.getBoundingClientRect();
  Object.assign(el.style, {
    display: "block",
    top: `${spot.y - 1}px`,
    left: `${content.left + 24}px`,
    width: `${content.width - 48}px`,
  });
}

/** Scrolls the editor while a drag hovers near its top or bottom edge. */
function autoScroll(view: EditorView, y: number) {
  const box = view.scrollDOM.getBoundingClientRect();
  const edge = 40;
  if (y < box.top + edge) view.scrollDOM.scrollTop -= Math.ceil((box.top + edge - y) / 4);
  else if (y > box.bottom - edge) view.scrollDOM.scrollTop += Math.ceil((y - box.bottom + edge) / 4);
}

/** Last rendered height of each image widget (by url, width, position and mode). */
const renderedHeights = new Map<string, number>();

class ImageWidget extends WidgetType {
  constructor(
    readonly url: string,
    readonly width: number | null,
    /** Which image link on its line this is, to find it again for resizing. */
    readonly nth: number,
    readonly selected: boolean,
  ) {
    super();
  }
  eq(o: ImageWidget) {
    return (
      o.url === this.url && o.width === this.width && o.nth === this.nth && o.selected === this.selected
    );
  }
  /**
   * CodeMirror falls back to this height whenever the decorations are rebuilt (on every
   * selection change here) and only re-measures if the content height moves, so it has to be
   * the image's real height, or clicks and drops below it land on the wrong line.
   */
  get estimatedHeight() {
    return renderedHeights.get(this.key) ?? 200;
  }
  private get key() {
    return `${this.url}\n${this.width}\n${this.nth}`;
  }
  /**
   * Selecting only toggles a class on the same element, so a drag that began with the click
   * keeps its pointer capture.
   */
  updateDOM(dom: HTMLElement) {
    if (dom.dataset.key !== this.key) return false;
    dom.classList.toggle("cm-image-selected", this.selected);
    return true;
  }
  toDOM(view: EditorView) {
    const wrap = document.createElement("span");
    wrap.className = "cm-image" + (this.selected ? " cm-image-selected" : "");
    wrap.dataset.key = this.key;
    const name = attachmentName(this.url);
    if (name !== null) wrap.dataset.image = name;
    wrap.dataset.nth = String(this.nth);
    const lineStart = () => view.state.doc.lineAt(view.posAtDOM(wrap)).from;

    const img = document.createElement("img");
    img.src = imageSrc(this.url);
    img.alt = "";
    img.draggable = false;
    if (this.width) img.style.width = `${this.width}px`;
    img.addEventListener("error", () => {
      wrap.classList.add("cm-image-missing");
      wrap.textContent = `Image not found: ${name ?? this.url}`;
    });
    img.addEventListener("load", () => {
      view.requestMeasure({
        read: () => wrap.getBoundingClientRect().height,
        write: (h) => {
          // Plus the wrapper's vertical margins.
          if (h > 0) renderedHeights.set(this.key, h + 8);
        },
      });
    });

    // A click selects the image; dragging it moves it to another line.
    img.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      if (!view.hasFocus) view.focus();
      const src = { line: lineStart(), nth: this.nth };
      view.dispatch({ effects: selectImage.of(src) });
      // Listen on the window: selecting may rebuild this image element mid-gesture.
      const x0 = e.clientX;
      const y0 = e.clientY;
      let dragging = false;
      let spot: DropSpot | null = null;
      const marker = document.createElement("div");
      marker.className = "jotsy-drop-line";
      const move = (ev: PointerEvent) => {
        if (!dragging && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return;
        if (!dragging) {
          dragging = true;
          document.body.append(marker);
          document.body.classList.add("jotsy-dragging-image");
        }
        autoScroll(view, ev.clientY);
        spot = dropSpot(view, ev.clientX, ev.clientY);
        showDropLine(view, marker, spot);
      };
      const up = (ev: PointerEvent) => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        window.removeEventListener("pointercancel", up);
        marker.remove();
        document.body.classList.remove("jotsy-dragging-image");
        if (dragging && spot && ev.type === "pointerup") moveImage(view, src, spot);
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
      window.addEventListener("pointercancel", up);
    });

    // Drag the corner to scale; the new width is written into the link on release.
    const handle = document.createElement("span");
    handle.className = "cm-image-handle";
    handle.title = "Drag to resize";
    handle.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      handle.setPointerCapture(e.pointerId);
      handle.classList.add("cm-image-handle-active");
      const startX = e.clientX;
      const startW = img.getBoundingClientRect().width;
      const maxW = view.contentDOM.clientWidth;
      let w = startW;
      const move = (ev: PointerEvent) => {
        w = Math.max(48, Math.min(maxW, startW + ev.clientX - startX));
        img.style.width = `${w}px`;
      };
      const up = () => {
        handle.classList.remove("cm-image-handle-active");
        handle.removeEventListener("pointermove", move);
        handle.removeEventListener("pointerup", up);
        handle.removeEventListener("pointercancel", up);
        if (Math.abs(w - startW) >= 2) {
          setImageWidth(view, view.posAtDOM(wrap), this.nth, w);
          view.dispatch({ effects: selectImage.of({ line: lineStart(), nth: this.nth }) });
        }
      };
      handle.addEventListener("pointermove", move);
      handle.addEventListener("pointerup", up);
      handle.addEventListener("pointercancel", up);
    });

    wrap.append(img, handle);
    return wrap;
  }
  ignoreEvent(e: Event) {
    // Let right-clicks reach the editor's context menu; everything else stays in the image.
    return e.type !== "contextmenu";
  }
}


// ---------- Callouts ----------

const CALLOUT_RE = /^(\s*>\s*)\[!([A-Za-z-]+)\]([+-]?)\s?(.*)$/;

const ICONS: Record<string, string> = {
  pencil:
    '<path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/><path d="m15 5 4 4"/>',
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
  flame:
    '<path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"/>',
  check: '<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>',
  help: '<circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><path d="M12 17h.01"/>',
  alert:
    '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
  zap: '<path d="M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z"/>',
  quote:
    '<path d="M16 3a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2 1 1 0 0 1 1 1v1a2 2 0 0 1-2 2 1 1 0 0 0-1 1v2a1 1 0 0 0 1 1 6 6 0 0 0 6-6V5a2 2 0 0 0-2-2z"/><path d="M5 3a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2 1 1 0 0 1 1 1v1a2 2 0 0 1-2 2 1 1 0 0 0-1 1v2a1 1 0 0 0 1 1 6 6 0 0 0 6-6V5a2 2 0 0 0-2-2z"/>',
};

/** Callout color families as "r, g, b" (the editor theme and the type menu both use them). */
export const CALLOUT_COLORS: Record<string, string> = {
  blue: "68, 138, 255",
  cyan: "0, 184, 212",
  green: "8, 185, 78",
  yellow: "236, 165, 0",
  orange: "233, 151, 63",
  red: "233, 49, 71",
  purple: "120, 82, 238",
  gray: "158, 158, 158",
};

export interface CalloutKind {
  /** What gets written in [!type]. */
  type: string;
  label: string;
  icon: string;
  color: string;
  /** Other names for the same look. */
  aliases: string[];
}

/** Every callout type, in menu order. An unknown type looks like the first one, Note. */
export const CALLOUT_KINDS: CalloutKind[] = [
  { type: "note", label: "Note", icon: "pencil", color: "blue", aliases: [] },
  { type: "tip", label: "Tip", icon: "flame", color: "cyan", aliases: ["hint", "important", "abstract", "summary", "tldr"] },
  { type: "info", label: "Info", icon: "info", color: "blue", aliases: ["todo"] },
  { type: "success", label: "Success", icon: "check", color: "green", aliases: ["check", "done"] },
  { type: "question", label: "Question", icon: "help", color: "yellow", aliases: ["help", "faq"] },
  { type: "warning", label: "Warning", icon: "alert", color: "orange", aliases: ["caution", "attention"] },
  { type: "danger", label: "Danger", icon: "zap", color: "red", aliases: ["error", "bug", "failure", "fail", "missing"] },
  { type: "example", label: "Example", icon: "info", color: "purple", aliases: [] },
  { type: "quote", label: "Quote", icon: "quote", color: "gray", aliases: ["cite"] },
];

export function calloutKind(type: string): CalloutKind {
  const t = type.toLowerCase();
  return CALLOUT_KINDS.find((k) => k.type === t || k.aliases.includes(t)) ?? CALLOUT_KINDS[0];
}

/** A callout kind's icon as SVG markup (it draws in currentColor). */
export function calloutIconSvg(kind: CalloutKind): string {
  return (
    `<svg class="cm-callout-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" ` +
    `stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[kind.icon]}</svg>`
  );
}

type CalloutMenu = (x: number, y: number, current: string, pick: (type: string) => void) => void;
let calloutMenu: CalloutMenu | null = null;

/** The app's menu for picking a callout type, set once at startup (this module can't import the app store). */
export function setCalloutMenu(m: CalloutMenu) {
  calloutMenu = m;
}

/** Writes `type` into the [!type] of the callout whose first line is at `lineFrom`. */
export function setCalloutType(view: EditorView, lineFrom: number, type: string) {
  const line = view.state.doc.lineAt(lineFrom);
  const m = line.text.match(CALLOUT_RE);
  if (!m) return;
  const from = line.from + m[1].length + 2;
  view.dispatch({ changes: { from, to: from + m[2].length, insert: type }, userEvent: "input.callout" });
}

class CalloutTitleWidget extends WidgetType {
  constructor(
    readonly type: string,
    /** Shown only when the callout has no title of its own. */
    readonly fallback: string,
  ) {
    super();
  }
  eq(other: CalloutTitleWidget) {
    return other.type === this.type && other.fallback === this.fallback;
  }
  toDOM(view: EditorView) {
    const el = document.createElement("span");
    el.className = "cm-callout-title";
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "cm-callout-type";
    btn.title = "Callout type";
    btn.innerHTML = calloutIconSvg(calloutKind(this.type));

    btn.addEventListener("mousedown", (e) => e.preventDefault());
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      if (!calloutMenu) return;
      const lineFrom = view.state.doc.lineAt(view.posAtDOM(el)).from;
      const r = btn.getBoundingClientRect();
      calloutMenu(r.left, r.bottom + 4, this.type, (type) => {
        setCalloutType(view, lineFrom, type);
        view.focus();
      });
    });
    el.append(btn);
    if (this.fallback) {
      const label = document.createElement("span");
      label.textContent = this.fallback;
      el.append(label);
    }
    return el;
  }
}

// ---------- Building decorations ----------

/** Non-GFM inline marks: ==highlight== and %%comment%%. */
// A highlight must start with a non-space; a comment may hold anything.
const PAIR_RE = /(==(?=\S)|%%)([\s\S]+?)\1/g;
const hlMark = Decoration.mark({ class: "cm-hl" });
const hlColorMarks = Object.fromEntries(
  HIGHLIGHT_COLORS.map((c) => [c.key, Decoration.mark({ class: `cm-hl cm-hl-${c.key}` })]),
) as Record<HighlightColor, Decoration>;
const taskDone = Decoration.mark({ class: "cm-task-done" });
/** Lines that start a new block: a list item or a heading. */
const BLOCK_START_RE = /^[\t ]*(?:(?:[-*+]|\d+[.)])[\t ]|#{1,6}[\t ])/;
const commentMark = Decoration.mark({ class: "cm-comment" });

type Built = {
  deco: DecorationSet;
  atomic: RangeSet<RangeValue>;
  pairs: RangeSet<RangeValue>;
  /** From a list item's line start (or its marker) to the end of its bullet or checkbox. */
  lists: RangeSet<RangeValue>;
  /** Code block fence lines: the opening ones (shown as the language label) and the closing ones. */
  openFences: RangeSet<RangeValue>;
  closeFences: RangeSet<RangeValue>;
};

function build(state: EditorState): Built {
  const doc = state.doc;
  const tree = ensureSyntaxTree(state, doc.length, 100) ?? syntaxTree(state);
  const focused = state.field(focusField);
  const picked = state.field(selectedImage, false) ?? null;
  const out: Range<Decoration>[] = [];
  /** Hidden inline marks: the cursor jumps over them. */
  const atomic: Range<Decoration>[] = [];
  /** The opening and closing marks of ==, **, ~~, `, %% pairs (for Backspace / Delete). */
  const pairs: Range<Decoration>[] = [];
  const hideMark = (from: number, to: number, pair: boolean) => {
    if (from >= to) return;
    out.push(hide.range(from, to));
    atomic.push(atomicMark.range(from, to));
    if (pair) pairs.push(atomicMark.range(from, to));
  };
  const lists: Range<Decoration>[] = [];
  const openFences: Range<Decoration>[] = [];
  const closeFences: Range<Decoration>[] = [];
  /** A bullet or checkbox in place of [from, to): always shown, the cursor never inside it. */
  // Lines starting with a list marker (after their indentation): their wrapped lines hang
  // under the item's text.
  const itemLines = new Set<number>();
  const listMarker = (deco: Decoration, from: number, to: number) => {
    out.push(deco.range(from, to));
    atomic.push(atomicMark.range(from, to));
    const line = doc.lineAt(from);
    // Indentation before the marker counts too: a click left of a bullet lands after it.
    const start = /^[\t ]*$/.test(doc.sliceString(line.from, from)) ? line.from : from;
    if (start === line.from) itemLines.add(line.from);
    lists.push(atomicMark.range(start, to));
  };
  const quoteLines = new Set<number>();

  // Lines being edited: touched by a selection range while focused.
  const active = new Set<number>();
  if (focused) {
    for (const r of state.selection.ranges) {
      const a = doc.lineAt(r.from).number;
      const b = doc.lineAt(r.to).number;
      for (let n = a; n <= b; n++) active.add(n);
    }
  }

  /** Ranges where ==hl== / %%comment%% scanning must not run (code). */
  const noInline: [number, number][] = [];
  const callouts: number[] = [];
  /** Starts of every line inside a callout. */
  const calloutLines = new Set<number>();
  const inside = (list: [number, number][], pos: number) => list.some(([a, b]) => pos >= a && pos <= b);

  tree.iterate({
    enter: (node) => {
      const name = node.name;

      if (name === "FencedCode") {
        const first = doc.lineAt(node.from);
        const last = doc.lineAt(node.to);
        noInline.push([first.from, last.to]);
        for (let n = first.number; n <= last.number; n++) {
          let cls = "cm-codeblock";
          if (n === first.number) cls += " cm-codeblock-first";
          if (n === last.number) cls += " cm-codeblock-last";
          out.push(Decoration.line({ class: cls }).range(doc.line(n).from));
        }
        // The opening fence becomes the language label in the block's corner and the closing one
        // is hidden, also while the block is edited. Both lines stay as the block's top and
        // bottom padding; the cursor never stops on them.
        const info = first.text.match(FENCE_RE)?.[3] ?? "";
        if (first.length) {
          out.push(Decoration.replace({ widget: new CodeLangWidget(languageLabel(info)) }).range(first.from, first.to));
          atomic.push(atomicMark.range(first.from, first.to));
          openFences.push(atomicMark.range(first.from, first.to));
        }
        if (last.number !== first.number && last.length && /^\s*(`{3,}|~{3,})\s*$/.test(last.text)) {
          out.push(hide.range(last.from, last.to));
          atomic.push(atomicMark.range(last.from, last.to));
          closeFences.push(atomicMark.range(last.from, last.to));
        }
        return false;
      }

      // A table renders as an editable table; its Markdown shows only while the cursor is on
      // its lines (Edit as Markdown, or typing a new one), never in a quote or a list.
      if (name === "Table") {
        if (isNestedTable(node.node)) return;
        const t = tableLines(doc, node.from, node.to);
        const a = doc.lineAt(t.from).number;
        const b = doc.lineAt(t.to).number;
        for (let n = a; n <= b; n++) if (active.has(n)) return;
        noInline.push([t.from, t.to]);
        out.push(Decoration.replace({ widget: new TableWidget(doc.sliceString(t.from, t.to)), block: true }).range(t.from, t.to));
        return false;
      }

      if (name === "HorizontalRule") {
        const line = doc.lineAt(node.from);
        if (!active.has(line.number)) {
          out.push(Decoration.line({ class: "cm-hr" }).range(line.from));
          out.push(hide.range(line.from, line.to));
        }
        return false;
      }

      if (name === "Blockquote") {
        const first = doc.lineAt(node.from);
        const m = first.text.match(CALLOUT_RE);
        if (!m) return;
        const last = doc.lineAt(node.to);
        callouts.push(first.from);
        const { color } = calloutKind(m[2]);
        for (let n = first.number; n <= last.number; n++) {
          let cls = `cm-callout cm-callout-${color} cm-in-callout`;
          if (n === first.number) cls += " cm-callout-first";
          if (n === last.number) cls += " cm-callout-last";
          out.push(Decoration.line({ class: cls }).range(doc.line(n).from));
          calloutLines.add(doc.line(n).from);
        }
        if (!active.has(first.number)) {
          const markerEnd = first.from + first.text.length - m[4].length;
          const title = m[4].trim();
          const fallback = title ? "" : m[2][0].toUpperCase() + m[2].slice(1).toLowerCase();
          out.push(Decoration.replace({ widget: new CalloutTitleWidget(m[2], fallback) }).range(first.from, markerEnd));
          if (title) out.push(Decoration.mark({ class: "cm-callout-title-text" }).range(markerEnd, first.to));
        }
        return;
      }

      // List markers always render: on the line being edited and under a selection.
      if (name === "TaskMarker") {
        const line = doc.lineAt(node.from);
        // Start at the item's own "-" so a quote's or callout's ">" before it stays put.
        const listMark = node.node.parent?.parent?.getChild("ListMark");
        const markStart = listMark ? listMark.from : line.from + line.text.match(/^\s*/)![0].length;
        const end = doc.sliceString(node.to, node.to + 1) === " " ? node.to + 1 : node.to;
        const checked = /x/i.test(doc.sliceString(node.from, node.to));
        listMarker(Decoration.replace({ widget: new CheckboxWidget(checked) }), markStart, end);
        return;
      }
      if (name === "Task") {
        // Checked tasks stay struck through while editing too.
        const m = doc.sliceString(node.from, node.to).match(/^\[[xX]\]\s?/);
        if (m && node.from + m[0].length < node.to) {
          // Strike each line's text only, so the line doesn't run through the indentation
          // of the item's continuation lines.
          const start = node.from + m[0].length;
          for (let n = doc.lineAt(start).number; n <= doc.lineAt(node.to).number; n++) {
            const line = doc.line(n);
            const from = Math.max(start, line.from + line.text.match(/^[\t ]*/)![0].length);
            const to = Math.min(node.to, line.to);
            if (from < to) out.push(taskDone.range(from, to));
          }
        }
        return;
      }
      if (name === "ListMark") {
        const mark = doc.sliceString(node.from, node.to);
        const next = doc.sliceString(node.to, node.to + 4);
        if (/^[-*+]$/.test(mark) && !/^ \[[ xX]\]/.test(next)) {
          // The bullet takes the space after "-" too, so its width matches a checkbox.
          const end = next.startsWith(" ") ? node.to + 1 : node.to;
          listMarker(bullet, node.from, end);
        } else if (/^\d+[.)]$/.test(mark) && next.startsWith(" ")) {
          // "1. " is as wide as a bullet, so numbered items' text lines up with the rest.
          out.push(numberMark.range(node.from, node.to + 1));
          const line = doc.lineAt(node.from);
          if (/^[\t ]*$/.test(doc.sliceString(line.from, node.from))) itemLines.add(line.from);
        }
        return;
      }

      // Everything below is inline markup, hidden on every line, the one being edited too.
      if (name === "HeaderMark") {
        const end = doc.sliceString(node.to, node.to + 1) === " " ? node.to + 1 : node.to;
        hideMark(node.from, end, false);
      } else if (name === "EmphasisMark" || name === "StrikethroughMark") {
        hideMark(node.from, node.to, true);
      } else if (name === "CodeMark") {
        if (node.node.parent?.name === "InlineCode") hideMark(node.from, node.to, true);
      } else if (name === "QuoteMark") {
        const line = doc.lineAt(node.from);
        // A callout's first line is already covered by its title widget.
        if (callouts.includes(line.from)) return;
        const inCallout = calloutLines.has(line.from);
        const end = doc.sliceString(node.to, node.to + 1) === " " ? node.to + 1 : node.to;
        if (!inCallout) out.push(Decoration.line({ class: "cm-quote-line" }).range(line.from));
        quoteLines.add(line.from);
        hideMark(node.from, end, false);
      }
    },
  });

  // Indent guides: drawn as the line's own background, one 1px stripe per level, so stripes
  // on consecutive lines join into one clean line with no overlap. Every
  // indented line gets them, in a list or not; lines inside code blocks break them.
  {
    const a = 1;
    const b = doc.lines;
    const levels: number[] = [];
    for (let n = a; n <= b; n++) {
      const line = doc.line(n);
      let level = inside(noInline, line.from) ? 0 : indentLevel(line.text);
      // An item's own continuation line (Shift+Enter) is indented to sit under the item's
      // text, not nested under it: no guide for that last level.
      if (level > 0 && !itemLines.has(line.from) && inListItem(tree, line.from + line.text.search(/\S/))) level--;
      levels.push(level);
    }
    // Nearest non-blank level above and below each line, in one pass each way.
    const prevLevel: number[] = [];
    const nextLevel: number[] = [];
    for (let i = 0, last = 0; i < levels.length; i++) {
      prevLevel[i] = last;
      if (levels[i] >= 0) last = levels[i];
    }
    for (let i = levels.length - 1, last = 0; i >= 0; i--) {
      nextLevel[i] = last;
      if (levels[i] >= 0) last = levels[i];
    }
    for (let n = a; n <= b; n++) {
      let level = levels[n - a];
      const line = doc.line(n);
      // Wrapped lines hang under the text: past the indentation and the item's marker.
      // Only for tab indentation, whose width is known (spaces depend on the font).
      if (level >= 0 && !quoteLines.has(line.from) && !inside(noInline, line.from)) {
        const tabs = line.text.match(/^\t*/)![0].length;
        const spaces = /^\t*[ ]/.test(line.text);
        const px = spaces ? 0 : tabs * INDENT_PX + (itemLines.has(line.from) ? INDENT_PX : 0);
        if (px > 0) out.push(hangLine(px).range(line.from));
      }
      // A blank line between nested lines keeps the guides running through it.
      if (level < 0) level = Math.min(prevLevel[n - a], nextLevel[n - a]);
      if (level > 0) out.push(guideLine(level).range(line.from));
    }
  }

  // Image links: the picture always replaces the link, on the line being edited too. The
  // cursor steps over it as one unit; the menu and the picture's own handles edit it.
  for (let n = 1; n <= doc.lines; n++) {
    const line = doc.line(n);
    if (!line.text.includes("![") || inside(noInline, line.from)) continue;
    // nth counts every match on the line, as setImageWidth does.
    let nth = -1;
    const isSelected = (i: number) => picked?.line === line.from && picked.nth === i;
    for (const m of line.text.matchAll(IMAGE_RE)) {
      nth++;
      const start = line.from + m.index!;
      if (inInlineCode(state, start)) continue;
      const width = imageWidth(m[1]);
      const widget = new ImageWidget(m[2], width, nth, isSelected(nth));
      out.push(Decoration.replace({ widget }).range(start, start + m[0].length));
      atomic.push(atomicMark.range(start, start + m[0].length));
    }
  }

  // Web links, titled or bare, on every line: a YouTube link becomes a preview card, any other
  // a chip with the site's icon.
  for (let n = 1; n <= doc.lines; n++) {
    const line = doc.line(n);
    if (!line.text.includes("http") || inside(noInline, line.from)) continue;
    for (const m of line.text.matchAll(LINK_RE)) {
      if (m[1]) continue; // an image link
      const url = m[3] ?? trimUrl(m[4]);
      const start = line.from + m.index!;
      const end = start + (m[3] ? m[0].length : url.length);
      if (inInlineCode(state, start)) continue;
      const text = (m[2] ?? "").trim();
      const own = text && text !== url ? text : "";
      const id = youtubeId(url);
      const widget = id ? new VideoWidget(url, id, own) : new LinkWidget(url, own);
      out.push(Decoration.replace({ widget }).range(start, end));
      atomic.push(atomicMark.range(start, end));
    }
  }

  // Every ✓ done mark shows in green, also while editing its line; not inside code.
  for (let n = 1; n <= doc.lines; n++) {
    const line = doc.line(n);
    if (!line.text.includes(SHOT_DONE_MARK) || inside(noInline, line.from)) continue;
    for (let i = line.text.indexOf(SHOT_DONE_MARK); i >= 0; i = line.text.indexOf(SHOT_DONE_MARK, i + 1)) {
      const at = line.from + i;
      if (!inInlineCode(state, at)) out.push(shotDoneMark.range(at, at + SHOT_DONE_MARK.length));
    }
  }

  // ==highlight== and %%comment%% aren't in the grammar. They may span the lines of one
  // paragraph, so match per run of non-blank lines, never across a blank one,
  // and never from one list item or heading into the next.
  for (let n = 1; n <= doc.lines; ) {
    const first = doc.line(n);
    if (!first.text.trim() || inside(noInline, first.from)) {
      n++;
      continue;
    }
    let last = first;
    while (last.number < doc.lines) {
      const next = doc.line(last.number + 1);
      if (!next.text.trim() || inside(noInline, next.from) || BLOCK_START_RE.test(next.text)) break;
      last = next;
    }
    n = last.number + 1;
    const text = doc.sliceString(first.from, last.to);
    PAIR_RE.lastIndex = 0;
    for (let m = PAIR_RE.exec(text); m; m = PAIR_RE.exec(text)) {
      const start = first.from + m.index;
      const end = start + m[0].length;
      if (inInlineCode(state, start)) {
        // Retry right after the skipped opener, so a real pair after the code still matches.
        PAIR_RE.lastIndex = m.index + 1;
        continue;
      }
      const len = m[1].length;
      // A colored highlight carries a color dot after the opening marks: ==🟣text==.
      const color = m[1] === "==" ? colorDot(m[2]) : null;
      out.push((m[1] === "==" ? (color ? hlColorMarks[color.key] : hlMark) : commentMark).range(start, end));
      hideMark(start, start + len + (color?.dot.length ?? 0), true);
      hideMark(end - len, end, true);
    }
  }

  return {
    deco: Decoration.set(out, true),
    atomic: RangeSet.of(atomic, true),
    pairs: RangeSet.of(pairs, true),
    lists: RangeSet.of(lists, true),
    openFences: RangeSet.of(openFences, true),
    closeFences: RangeSet.of(closeFences, true),
  };
}


export function inInlineCode(state: EditorState, pos: number): boolean {
  for (let n: ReturnType<typeof syntaxTree>["topNode"] | null = syntaxTree(state).resolveInner(pos, 1); n; n = n.parent) {
    if (n.name === "InlineCode" || n.name === "FencedCode") return true;
  }
  return false;
}

/**
 * What the decorations depend on in the selection: the lines it touches, plus exact positions
 * only where they matter (selections, and cursors near a line start, where list markers are).
 * Moving the cursor along a line then needs no rebuild.
 */
function selectionKey(state: EditorState): string {
  if (!state.field(focusField)) return "";
  const parts: string[] = [];
  for (const r of state.selection.ranges) {
    const line = state.doc.lineAt(r.from);
    if (!r.empty) parts.push(`${r.from}-${r.to}`);
    else {
      const lead = line.text.match(/^[\t >]*/)![0].length;
      parts.push(r.from - line.from <= lead + 8 ? `${r.from}` : `L${line.number}`);
    }
  }
  return parts.join(",");
}

const previewField = StateField.define<Built & { key: string }>({
  create: (state) => ({ ...build(state), key: selectionKey(state) }),
  update(value, tr) {
    const focusChanged = tr.effects.some((e) => e.is(setFocus));
    const imageChanged = tr.startState.field(selectedImage, false) !== tr.state.field(selectedImage, false);
    const treeChanged = syntaxTree(tr.startState) !== syntaxTree(tr.state);
    if (tr.docChanged || focusChanged || treeChanged || imageChanged) return { ...build(tr.state), key: selectionKey(tr.state) };
    if (tr.selection) {
      const key = selectionKey(tr.state);
      if (key !== value.key) return { ...build(tr.state), key };
    }
    return value;
  },
  provide: (f) => [
    EditorView.decorations.from(f, (v) => v.deco),
    EditorView.atomicRanges.of((view) => view.state.field(f).atomic),
  ],
});

/**
 * Backspace / Delete next to a hidden pair mark deletes the character beyond it instead of
 * half the pair, so the formatting stays intact. When that empties the pair, the marks go too.
 */
/** End of the run of hidden pair marks that starts (forward) or ends (backward) at pos; pos if none. */
function skipPairMarks(state: EditorState, pos: number, fwd: boolean): number {
  const { pairs } = state.field(previewField);
  for (let moved = true; moved; ) {
    moved = false;
    pairs.between(Math.max(0, pos - 1), pos + 1, (from, to) => {
      if (fwd ? from === pos : to === pos) {
        pos = fwd ? to : from;
        moved = true;
        return false;
      }
    });
  }
  return pos;
}

/** Indent plus a list marker (with checkbox), quote mark or heading mark at the start of a line. */
const LINE_MARKUP_RE = /^[\t ]*(?:(?:[-*+]|\d+[.)])(?:[\t ]+\[[ xX]\])?(?=[\t ]|$)|>|#{1,6}(?=[\t ]|$))?[\t ]*/;

/**
 * Delete at the end of a line (hidden closing marks count as the end) joins the next line
 * without its bullet, checkbox, number, quote or heading mark, which would otherwise land
 * in the middle of this line. An item with no text is removed whole.
 */
function joinNextLine(view: EditorView): boolean {
  const { state } = view;
  const r = state.selection.main;
  if (!r.empty || state.selection.ranges.length > 1) return false;
  const pos = skipPairMarks(state, r.head, true);
  const line = state.doc.lineAt(pos);
  if (pos !== line.to || line.number === state.doc.lines) return false;
  const below = state.doc.line(line.number + 1);
  if (inInlineCode(state, below.from) || /^[\t ]*\|/.test(below.text)) return false;
  const markup = below.text.match(LINE_MARKUP_RE)![0].length;
  if (!markup) return false;
  const rest = below.text.slice(markup);
  view.dispatch({
    changes: rest ? { from: pos, to: below.from + markup } : { from: line.to, to: below.to },
    selection: EditorSelection.cursor(pos),
    scrollIntoView: true,
    userEvent: "delete.forward",
  });
  return true;
}

function deleteAcrossMarks(view: EditorView, forward: boolean): boolean {
  const { state } = view;
  if (state.selection.ranges.some((r) => !r.empty)) return false;
  const skip = (pos: number, fwd: boolean) => skipPairMarks(state, pos, fwd);
  // Backspace at the start of formatted text in a list item, quote or heading: step over the
  // opening marks and let the Markdown command handle the marker, instead of eating the space
  // after it ("- ~~a~~" must not become "-~~a~~").
  if (!forward && state.selection.ranges.length === 1) {
    const head = state.selection.main.head;
    const pos = skip(head, false);
    const line = state.doc.lineAt(pos);
    const markup = line.text.match(LINE_MARKUP_RE)![0].length;
    if (pos !== head && markup && pos === line.from + markup) {
      view.dispatch({ selection: EditorSelection.cursor(pos) });
      return deleteMarkupBackward(view);
    }
  }
  let handled = false;
  const tr = state.changeByRange((range) => {
    const pos = skip(range.head, forward);
    const line = state.doc.lineAt(pos);
    // Never join lines this way: at a line edge, just step over the marks.
    if (forward ? pos === line.to : pos === line.from) {
      if (pos === range.head) return { range };
      handled = true;
      return { range: EditorSelection.cursor(pos) };
    }
    const next = line.from + findClusterBreak(line.text, pos - line.from, forward);
    let from = Math.min(pos, next);
    let to = Math.max(pos, next);
    // The deleted text was all that sat between an opening and a closing mark: drop both.
    const open = skip(from, false);
    const close = skip(to, true);
    const emptied = open !== from && close !== to;
    if (pos === range.head && !emptied) return { range };
    handled = true;
    if (emptied) {
      from = open;
      to = close;
    }
    return { changes: { from, to }, range: EditorSelection.cursor(from) };
  });
  if (!handled) return false;
  view.dispatch(state.update(tr, { scrollIntoView: true, userEvent: forward ? "delete.forward" : "delete.backward" }));
  return true;
}

/**
 * A cursor never sits before a bullet or checkbox: a click or arrow key that lands there moves
 * it right after the marker, where typing goes into the item.
 */
const cursorAfterListMarker = EditorState.transactionFilter.of((tr) => {
  if (!tr.selection || tr.selection.ranges.some((r) => !r.empty)) return tr;
  const { lists } = tr.state.field(previewField);
  let moved = false;
  const sel = EditorSelection.create(
    tr.selection.ranges.map((r) => {
      let to = -1;
      lists.between(r.head, r.head, (from, end) => {
        if (r.head >= from && r.head < end) to = end;
      });
      if (to < 0) return r;
      moved = true;
      return EditorSelection.cursor(to);
    }),
    tr.selection.mainIndex,
  );
  return moved ? [tr, { selection: sel, sequential: true }] : tr;
});

/** The fence line (opening or closing) that `pos` sits on, if any. */
function fenceAt(set: RangeSet<RangeValue>, pos: number): { from: number; to: number } | null {
  let hit: { from: number; to: number } | null = null;
  set.between(pos, pos, (from, to) => {
    if (pos >= from && pos <= to) hit = { from, to };
  });
  return hit;
}

/**
 * The cursor never stops on a code block's hidden fence lines: it goes on past them in the
 * direction it was moving, into the code or out of the block.
 */
const cursorOffFences = EditorState.transactionFilter.of((tr) => {
  if (!tr.selection || tr.selection.ranges.some((r) => !r.empty)) return tr;
  const { openFences, closeFences } = tr.state.field(previewField);
  const doc = tr.newDoc;
  const before = tr.changes.mapPos(tr.startState.selection.main.head);
  let moved = false;
  const sel = EditorSelection.create(
    tr.selection.ranges.map((r) => {
      const fence = fenceAt(openFences, r.head) ?? fenceAt(closeFences, r.head);
      if (!fence) return r;
      const line = doc.lineAt(fence.from);
      const next = line.number < doc.lines ? doc.line(line.number + 1).from : null;
      const prev = line.number > 1 ? doc.line(line.number - 1).to : null;
      const target = r.head >= before ? (next ?? prev) : (prev ?? next);
      if (target === null) return r;
      moved = true;
      return EditorSelection.cursor(target);
    }),
    tr.selection.mainIndex,
  );
  return moved ? [tr, { selection: sel, sequential: true }] : tr;
});

/**
 * Backspace and Delete never join a line with a hidden fence, which would break the block.
 * Backspace in an empty block removes the whole block.
 */
function guardFences(view: EditorView, forward: boolean): boolean {
  const { state } = view;
  const r = state.selection.main;
  if (!r.empty || state.selection.ranges.length > 1) return false;
  const { openFences, closeFences } = state.field(previewField);
  const line = state.doc.lineAt(r.head);
  if (!forward && r.head === line.from && line.number > 1) {
    const above = state.doc.line(line.number - 1);
    if (fenceAt(openFences, above.from)) {
      // The block's first code line. When it's the only one and empty, the block goes.
      const below = line.number < state.doc.lines ? state.doc.line(line.number + 1) : null;
      if (!line.text.trim() && below && fenceAt(closeFences, below.from)) {
        const to = below.number < state.doc.lines ? below.to + 1 : below.to;
        view.dispatch({ changes: { from: above.from, to }, selection: { anchor: above.from }, userEvent: "delete" });
      }
      return true;
    }
    // The line right under a block: an empty one may go, text steps into the block instead.
    if (fenceAt(closeFences, above.from)) {
      if (line.text) {
        const code = above.number > 1 ? state.doc.line(above.number - 1).to : above.from;
        view.dispatch({ selection: { anchor: code }, scrollIntoView: true });
        return true;
      }
      return false;
    }
  }
  if (forward && r.head === line.to && line.number < state.doc.lines) {
    const below = state.doc.line(line.number + 1);
    if (fenceAt(closeFences, below.from)) return true;
    if (fenceAt(openFences, below.from)) return !!line.text;
  }
  return false;
}

/**
 * Ctrl+Backspace / Ctrl+Delete next to hidden marks: step over them first, so the word goes
 * and not the invisible "~~" (the default command then deletes from there).
 */
function stepOverMarks(view: EditorView, forward: boolean): boolean {
  const { state } = view;
  if (state.selection.ranges.length > 1 || !state.selection.main.empty) return false;
  const head = state.selection.main.head;
  const pos = skipPairMarks(state, head, forward);
  if (pos !== head) view.dispatch({ selection: EditorSelection.cursor(pos) });
  return false;
}

const markKeys = Prec.high(
  keymap.of([
    { key: "Backspace", run: (view) => guardFences(view, false) || deleteAcrossMarks(view, false) },
    { key: "Delete", run: (view) => guardFences(view, true) || joinNextLine(view) || deleteAcrossMarks(view, true) },
    { key: "Mod-Backspace", run: (view) => stepOverMarks(view, false) },
    { key: "Mod-Delete", run: (view) => guardFences(view, true) || joinNextLine(view) || stepOverMarks(view, true) },
  ]),
);

/** Paired inline marks: ***, **, ~~, ==, %%. */
const MARK_PAIR_RE = /(\*\*\*|\*\*|~~|==|%%)(?=\S)(.+?)(?<=\S)\1/g;

interface MarkPair {
  /** The opening mark is open..openEnd, the closing one close..closeEnd. */
  open: number;
  openEnd: number;
  close: number;
  closeEnd: number;
}

/** Every pair of inline marks in `text` (nested ones too), with positions offset by `base`. */
function markPairs(text: string, base: number): MarkPair[] {
  const out: MarkPair[] = [];
  for (const m of text.matchAll(MARK_PAIR_RE)) {
    const open = base + m.index!;
    const len = m[1].length;
    const closeEnd = open + m[0].length;
    out.push({ open, openEnd: open + len, close: closeEnd - len, closeEnd });
    out.push(...markPairs(m[2], open + len));
  }
  return out;
}

const isSpace = (s: string) => s === " " || s === "\t";

/**
 * Deleting never leaves half of a pair of marks behind. When all the text between them goes,
 * both marks go too ("~~abc~~" with "abc" deleted leaves nothing, not "~~~~"); when the
 * deletion cuts into a mark but text is left, the mark stays. A space is never left right
 * inside a mark, where it would break the formatting ("~~abc ~~" shows raw).
 */
const keepMarkPairs = EditorState.transactionFilter.of((tr) => {
  if (!tr.docChanged || !tr.isUserEvent("delete") || tr.startState.selection.ranges.length > 1) return tr;
  const doc = tr.startState.doc;
  const dels: { from: number; to: number }[] = [];
  let insertsText = false;
  tr.changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
    if (inserted.length) insertsText = true;
    dels.push({ from: fromA, to: toA });
  });
  if (insertsText || dels.length !== 1) return tr;
  let { from, to } = dels[0];
  const first = doc.lineAt(from);
  const last = doc.lineAt(to);
  const pairs = [...markPairs(first.text, first.from), ...(last.number === first.number ? [] : markPairs(last.text, last.from))];
  if (!pairs.length) return tr;
  const covers = (p: MarkPair) => from <= p.openEnd && to >= p.close;
  // All the text of a pair goes: so do its marks (which may then take in an outer pair).
  for (let again = true; again; ) {
    again = false;
    for (const p of pairs) {
      if (covers(p) && (from > p.open || to < p.closeEnd)) {
        from = Math.min(from, p.open);
        to = Math.max(to, p.closeEnd);
        again = true;
      }
    }
  }
  // Marks of the pairs that stay are put back, whole, where the deletion closes up.
  const kept: { at: number; text: string; closing: boolean; pair: MarkPair }[] = [];
  for (const p of pairs) {
    if (covers(p)) continue;
    for (const [a, b, closing] of [[p.open, p.openEnd, false], [p.close, p.closeEnd, true]] as const) {
      if (from < b && to > a) kept.push({ at: a, text: doc.sliceString(a, b), closing, pair: p });
    }
  }
  for (const k of kept) {
    from = Math.min(from, k.at);
    to = Math.max(to, k.at + k.text.length);
  }
  kept.sort((a, b) => a.at - b.at);
  // No space left just inside a mark that now meets the deletion's edge.
  for (const p of pairs) {
    if (covers(p)) continue;
    const closesHere = to === p.close || kept.some((k) => k.pair === p && k.closing);
    const opensHere = from === p.openEnd || kept.some((k) => k.pair === p && !k.closing);
    if (closesHere && !opensHere) while (from > p.openEnd && isSpace(doc.sliceString(from - 1, from))) from--;
    if (opensHere && !closesHere) while (to < p.close && isSpace(doc.sliceString(to, to + 1))) to++;
  }
  if (from === dels[0].from && to === dels[0].to && !kept.length) return tr;
  const insert = kept.map((k) => k.text).join("");
  return {
    changes: { from, to, insert },
    selection: EditorSelection.cursor(from),
    userEvent: tr.annotation(Transaction.userEvent),
    scrollIntoView: tr.scrollIntoView,
  };
});

/** While an image is selected the text cursor is hidden: it would blink beside the picture. */
const hideCursorForImage = EditorView.editorAttributes.compute([selectedImage], (s) =>
  s.field(selectedImage) ? { class: "cm-image-picked" } : ({} as Record<string, string>),
);

export const liveMarks: Extension = [
  focusField,
  focusTracker,
  selectedImage,
  previewField,
  imageKeys,
  tableEvents,
  markKeys,
  keepMarkPairs,
  cursorAfterListMarker,
  cursorOffFences,
  imageDeselect,
  hideCursorForImage,
];
