// Pasting into a note keeps lists that only the copied HTML has: a browser's plain text for
// a numbered or bulleted list drops the "1." and "-" marks, so the list would paste as loose
// lines. When the HTML has a list, it is turned into Markdown instead.

import { EditorView } from "@codemirror/view";
import { syntaxTree } from "@codemirror/language";

const BLOCKS = new Set(["P", "DIV", "SECTION", "ARTICLE", "HEADER", "FOOTER", "MAIN", "TABLE", "TR", "FIGURE"]);

/** Markdown for the inline content of `node`: bold, italic, code, strike and links kept. */
function inline(node: Node): string {
  let out = "";
  for (const child of node.childNodes) {
    if (child.nodeType === Node.TEXT_NODE) {
      out += (child.textContent ?? "").replace(/\s+/g, " ");
      continue;
    }
    if (!(child instanceof HTMLElement)) continue;
    const tag = child.tagName;
    if (tag === "UL" || tag === "OL") continue; // nested lists come out as lines of their own
    if (tag === "BR") {
      out += "\n";
      continue;
    }
    const text = inline(child);
    const wrap = (mark: string) => {
      // Marks hug the text: "** bold **" isn't bold in Markdown.
      const m = text.match(/^(\s*)([\s\S]*?)(\s*)$/)!;
      return m[2] ? `${m[1]}${mark}${m[2]}${mark}${m[3]}` : text;
    };
    if (tag === "STRONG" || tag === "B") out += wrap("**");
    else if (tag === "EM" || tag === "I") out += wrap("*");
    else if (tag === "S" || tag === "DEL" || tag === "STRIKE") out += wrap("~~");
    else if (tag === "CODE") out += wrap("`");
    else if (tag === "A" && (child as HTMLAnchorElement).href.startsWith("http")) {
      const href = (child as HTMLAnchorElement).href;
      out += text.trim() && text.trim() !== href ? `[${text.trim()}](${href})` : href;
    } else out += text;
  }
  return out;
}

/** Trims each line's spaces and drops spaces doubled by joined text nodes. */
const tidy = (s: string) =>
  s
    .split("\n")
    .map((l) => l.replace(/ {2,}/g, " ").trim())
    .join("\n");

/** Markdown lines for a list, its items indented one tab per nesting level. */
function list(el: HTMLElement, depth: number, out: string[]) {
  const ordered = el.tagName === "OL";
  let n = Number((el as HTMLOListElement).start) || 1;
  for (const li of el.children) {
    if (li.tagName !== "LI") continue;
    const indent = "\t".repeat(depth);
    const box = li.querySelector(":scope > input[type=checkbox]") as HTMLInputElement | null;
    const marker = ordered ? `${n++}. ` : box ? `- [${box.checked ? "x" : " "}] ` : "- ";
    // Paragraphs inside an item ("loose" lists) join into the item's text.
    const parts = [...li.childNodes].filter((c) => !(c instanceof HTMLElement && (c.tagName === "UL" || c.tagName === "OL")));
    const holder = document.createElement("div");
    for (const p of parts) holder.appendChild(p.cloneNode(true));
    const text = tidy(inline(holder)).replace(/\n+/g, " ").trim();
    out.push(indent + marker + text);
    for (const sub of li.children) if (sub.tagName === "UL" || sub.tagName === "OL") list(sub as HTMLElement, depth + 1, out);
  }
}

/** Markdown blocks for `node`'s children, in order. */
function blocks(node: Node, out: string[]) {
  let para = "";
  const flush = () => {
    const t = tidy(para).trim();
    if (t) out.push(t, "");
    para = "";
  };
  for (const child of node.childNodes) {
    if (!(child instanceof HTMLElement)) {
      if (child.nodeType === Node.TEXT_NODE) para += (child.textContent ?? "").replace(/\s+/g, " ");
      continue;
    }
    const tag = child.tagName;
    if (tag === "STYLE" || tag === "SCRIPT" || tag === "META" || tag === "TITLE") continue;
    if (tag === "UL" || tag === "OL") {
      flush();
      list(child, 0, out);
      out.push("");
    } else if (/^H[1-6]$/.test(tag)) {
      flush();
      out.push("#".repeat(Number(tag[1])) + " " + tidy(inline(child)).replace(/\n+/g, " ").trim(), "");
    } else if (tag === "PRE") {
      flush();
      out.push("```", (child.textContent ?? "").replace(/\n$/, ""), "```", "");
    } else if (tag === "BLOCKQUOTE") {
      flush();
      const inner: string[] = [];
      blocks(child, inner);
      while (inner.length && !inner[inner.length - 1]) inner.pop();
      out.push(...inner.map((l) => (l ? `> ${l}` : ">")), "");
    } else if (tag === "HR") {
      flush();
      out.push("---", "");
    } else if (BLOCKS.has(tag) || tag === "BODY" || tag === "HTML") {
      flush();
      blocks(child, out);
    } else if (tag === "BR") {
      para += "\n";
    } else {
      para += inline({ childNodes: [child] } as unknown as Node);
    }
  }
  flush();
}

/** Markdown for pasted HTML, or null when it has no list, so plain text pastes as it is. */
export function htmlToMarkdown(html: string): string | null {
  const doc = new DOMParser().parseFromString(html, "text/html");
  if (!doc.body.querySelector("ol > li, ul > li")) return null;
  const out: string[] = [];
  blocks(doc.body, out);
  while (out.length && !out[out.length - 1]) out.pop();
  // One blank line between blocks at most.
  return out.join("\n").replace(/\n{3,}/g, "\n\n");
}

/** Whether `pos` is inside a fenced code block, where pasted text stays as it is. */
function inCode(view: EditorView, pos: number): boolean {
  for (let n: ReturnType<typeof syntaxTree>["topNode"] | null = syntaxTree(view.state).resolveInner(pos, -1); n; n = n.parent) {
    if (n.name === "FencedCode" || n.name === "InlineCode") return true;
  }
  return false;
}

/** In notes: lists copied from a web page or a chat paste as Markdown lists. */
export const htmlListPaste = EditorView.domEventHandlers({
  paste(e, view) {
    const html = e.clipboardData?.getData("text/html");
    if (!html || (e.clipboardData?.files.length ?? 0) > 0) return false;
    const range = view.state.selection.main;
    if (inCode(view, range.from)) return false;
    const md = htmlToMarkdown(html);
    if (md === null) return false;
    e.preventDefault();
    view.dispatch(view.state.replaceSelection(md), { userEvent: "input.paste", scrollIntoView: true });
    return true;
  },
});
