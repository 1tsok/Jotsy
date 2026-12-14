// Web links. YouTube links show as preview cards: the video's thumbnail with its title. Other
// links show as chips: the site's icon and the link text (or the site's name for a bare URL).
// Both open in the browser on click. The note keeps a plain link: "[Text](https://…)", or the
// bare URL. A bare YouTube URL pasted into a note becomes a titled link once the title arrives.

import { MapMode, type EditorState } from "@codemirror/state";
import { EditorView, ViewPlugin, WidgetType, type ViewUpdate } from "@codemirror/view";
import { api } from "./api";

/** A Markdown link (group 1: "!" for an image, 2: text, 3: url) or a bare URL (group 4). */
export const LINK_RE = /(!?)\[([^\]\n]*)\]\(\s*<?(https?:\/\/[^\s)>]+)>?(?:\s+"[^"\n]*")?\s*\)|(https?:\/\/[^\s<>()[\]]+)/g;

/** A bare URL without the punctuation that usually ends the sentence around it. */
export function trimUrl(url: string): string {
  return url.replace(/[.,;:!?'"]+$/, "");
}

/** The 11-character id of a YouTube video link, or null for any other URL. */
export function youtubeId(url: string): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  const host = u.hostname.replace(/^(www\.|m\.|music\.)/, "");
  let id: string | null = null;
  if (host === "youtu.be") id = u.pathname.slice(1).split("/")[0];
  else if (host === "youtube.com" || host === "youtube-nocookie.com") {
    if (u.pathname === "/watch") id = u.searchParams.get("v");
    else id = u.pathname.match(/^\/(?:shorts|embed|live|v)\/([^/]+)/)?.[1] ?? null;
  }
  return id && /^[\w-]{11}$/.test(id) ? id : null;
}

const titles = new Map<string, Promise<string | null>>();

/**
 * The video's title from YouTube's oEmbed endpoint; null offline, or when the owner turned
 * embedding off (YouTube then refuses to say). Asked once per video per session.
 */
export function videoTitle(id: string): Promise<string | null> {
  let title = titles.get(id);
  if (!title) {
    const url = `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${id}`)}`;
    title = fetch(url)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => (typeof j?.title === "string" && j.title.trim() ? j.title.trim() : null))
      .catch(() => null);
    titles.set(id, title);
    // A failure offline shouldn't stick for the whole session.
    void title.then((t) => t === null && setTimeout(() => titles.delete(id), 60_000));
  }
  return title;
}

const PLAY_ICON =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M9 7.5v9a.5.5 0 0 0 .77.42l7-4.5a.5.5 0 0 0 0-.84l-7-4.5A.5.5 0 0 0 9 7.5z"/></svg>';

export class VideoWidget extends WidgetType {
  constructor(
    readonly url: string,
    readonly id: string,
    /** The link's own text, if it has one other than the URL. */
    readonly title: string,
  ) {
    super();
  }
  eq(o: VideoWidget) {
    return o.url === this.url && o.id === this.id && o.title === this.title;
  }
  /** A 320×180 thumbnail plus the title row and margins; the card has a fixed size. */
  get estimatedHeight() {
    return 228;
  }
  toDOM() {
    const card = document.createElement("span");
    card.className = "cm-video";
    card.title = this.url;
    card.setAttribute("role", "link");

    const thumb = document.createElement("span");
    thumb.className = "cm-video-thumb";
    const img = document.createElement("img");
    img.src = `https://i.ytimg.com/vi/${this.id}/mqdefault.jpg`;
    img.alt = "";
    img.draggable = false;
    // Offline the card shrinks to a one-line chip: icon and title.
    img.addEventListener("error", () => card.classList.add("cm-video-offline"));
    const play = document.createElement("span");
    play.className = "cm-video-play";
    play.innerHTML = PLAY_ICON;
    thumb.append(img, play);

    const label = document.createElement("span");
    label.className = "cm-video-title";
    label.textContent = this.title || "YouTube video";
    if (!this.title) void videoTitle(this.id).then((t) => t && (label.textContent = t));

    card.append(thumb, label);
    card.addEventListener("mousedown", (e) => {
      if (e.button === 0) e.preventDefault();
    });
    card.addEventListener("click", (e) => {
      e.preventDefault();
      void api.openUrl(this.url);
    });
    return card;
  }
  ignoreEvent(e: Event) {
    // Right-clicks reach the editor's context menu; everything else stays in the card.
    return e.type !== "contextmenu";
  }
}

const GLOBE_ICON =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/></svg>';

/** The site's name for a bare URL: its host without "www.". */
export function siteName(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

export class LinkWidget extends WidgetType {
  constructor(
    readonly url: string,
    /** The link's own text, if it has one other than the URL. */
    readonly text: string,
  ) {
    super();
  }
  eq(o: LinkWidget) {
    return o.url === this.url && o.text === this.text;
  }
  toDOM() {
    const chip = document.createElement("span");
    chip.className = "cm-link";
    chip.title = this.url;
    chip.setAttribute("role", "link");

    const icon = document.createElement("span");
    icon.className = "cm-link-icon";
    let host = "";
    try {
      host = new URL(this.url).host;
    } catch {}
    // The site's own icon; the globe stands in when it has none or the app is offline.
    const img = document.createElement("img");
    img.alt = "";
    img.draggable = false;
    img.addEventListener("error", () => (icon.innerHTML = GLOBE_ICON));
    if (host) {
      img.src = `https://${host}/favicon.ico`;
      icon.append(img);
    } else icon.innerHTML = GLOBE_ICON;

    const label = document.createElement("span");
    label.className = "cm-link-text";
    label.textContent = this.text || siteName(this.url);

    chip.append(icon, label);
    chip.addEventListener("mousedown", (e) => {
      if (e.button === 0) e.preventDefault();
    });
    chip.addEventListener("click", (e) => {
      e.preventDefault();
      void api.openUrl(this.url);
    });
    return chip;
  }
  ignoreEvent(e: Event) {
    return e.type !== "contextmenu";
  }
}

/** A web link found in the note: where it is, its URL and its own text ("" for a bare URL). */
export type FoundLink = { from: number; to: number; url: string; text: string };

/** Every web link on the line at `pos` (image links excluded). */
export function linksOnLine(state: EditorState, pos: number): FoundLink[] {
  const line = state.doc.lineAt(pos);
  const out: FoundLink[] = [];
  for (const m of line.text.matchAll(LINK_RE)) {
    if (m[1]) continue;
    const from = line.from + m.index!;
    if (m[3]) out.push({ from, to: from + m[0].length, url: m[3], text: m[2].trim() });
    else {
      const url = trimUrl(m[4]);
      out.push({ from, to: from + url.length, url, text: "" });
    }
  }
  return out;
}

/** The link starting at `pos`, as the editor shows it. */
export function linkAt(state: EditorState, pos: number): FoundLink | null {
  return linksOnLine(state, pos).find((l) => l.from === pos) ?? null;
}

/** Markdown for a link: "[text](url)", or the bare URL when there's no text. */
export function linkMarkdown(text: string, url: string): string {
  const t = text.trim();
  return t && t !== url ? `[${linkText(t)}](${url})` : url;
}

/** Link text for a title: brackets escaped, one line. */
function linkText(title: string): string {
  return title.replace(/\s+/g, " ").replace(/([[\]\\])/g, "\\$1");
}

/** Bare YouTube URLs in pasted text become "[Title](url)" once the title is known. */
export const videoPaste = ViewPlugin.fromClass(
  class {
    /** Bare URLs waiting for their title: where they start now, and the URL. */
    pending: { pos: number; url: string }[] = [];
    dead = false;

    constructor(readonly view: EditorView) {}

    update(u: ViewUpdate) {
      if (!u.docChanged) return;
      this.pending = this.pending.flatMap((p) => {
        const pos = u.changes.mapPos(p.pos, 1, MapMode.TrackDel);
        return pos === null ? [] : [{ pos, url: p.url }];
      });
      if (!u.transactions.some((tr) => tr.isUserEvent("input.paste"))) return;
      u.changes.iterChangedRanges((_fromA, _toA, fromB, toB) => {
        const line = u.state.doc.lineAt(fromB);
        const end = u.state.doc.lineAt(toB).to;
        const text = u.state.doc.sliceString(line.from, end);
        for (const m of text.matchAll(LINK_RE)) {
          if (!m[4]) continue;
          const url = trimUrl(m[4]);
          const pos = line.from + m.index!;
          const id = youtubeId(url);
          if (!id || pos < fromB || pos + url.length > toB) continue;
          this.pending.push({ pos, url });
          void videoTitle(id).then((title) => this.resolve(url, title));
        }
      });
    }

    resolve(url: string, title: string | null) {
      const i = this.pending.findIndex((p) => p.url === url);
      if (i < 0) return;
      // Its current spot, after whatever was typed meanwhile.
      const pos = this.pending[i].pos;
      this.pending.splice(i, 1);
      if (this.dead || !title || this.view.state.doc.sliceString(pos, pos + url.length) !== url) return;
      this.view.dispatch({
        changes: { from: pos, to: pos + url.length, insert: `[${linkText(title)}](${url})` },
        userEvent: "input.video",
      });
    }

    destroy() {
      this.dead = true;
    }
  },
);
