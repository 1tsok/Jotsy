import { describe, expect, it } from "vitest";
import { htmlToMarkdown } from "./pastehtml";

describe("pasting HTML lists", () => {
  it("keeps numbers, bullets, nesting and inline formatting", () => {
    const html =
      "<p>Here is <strong>what's missing</strong>:</p>" +
      "<ol><li><p>Find in <em>files</em>. Searches <code>text</code>.</p></li>" +
      "<li>Close tabs<ul><li>Close others</li><li>Close <a href='https://example.com/a'>saved</a></li></ul></li></ol>" +
      "<p>Done.</p>";
    expect(htmlToMarkdown(html)).toBe(
      "Here is **what's missing**:\n\n" +
        "1. Find in *files*. Searches `text`.\n" +
        "2. Close tabs\n" +
        "\t- Close others\n" +
        "\t- Close [saved](https://example.com/a)\n\n" +
        "Done.",
    );
  });

  it("starts at the list's own number and keeps checkboxes", () => {
    expect(htmlToMarkdown('<ol start="3"><li>c</li><li>d</li></ol>')).toBe("3. c\n4. d");
    expect(htmlToMarkdown('<ul><li><input type="checkbox" checked> done</li><li><input type="checkbox"> todo</li></ul>')).toBe("- [x] done\n- [ ] todo");
  });

  it("leaves HTML without a list to the plain text", () => {
    expect(htmlToMarkdown("<p>Just <b>text</b></p>")).toBeNull();
  });
});
