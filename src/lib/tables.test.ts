import { describe, expect, it } from "vitest";
import {
  deleteColumn,
  deleteRow,
  duplicateColumn,
  duplicateRow,
  moveColumn,
  moveRow,
  sortByColumn,
  insertColumn,
  insertRow,
  cellsToTsv,
  parseInline,
  plainText,
  toRawEnd,
  toRawStart,
  toVisible,
  tsvToCells,
  visibleText,
  parseTable,
  renderInline,
  serializeTable,
  setAlign,
  setCell,
  splitRow,
} from "./tablemodel";

const SAMPLE = `| Feature | Status | Cost |
| :--- | :---: | ---: |
| Export | Ready | $0 |
| Sync | Beta | $12 |`;

describe("table model", () => {
  it("parses cells and alignment", () => {
    const m = parseTable(SAMPLE);
    expect(m.align).toEqual(["left", "center", "right"]);
    expect(m.rows).toEqual([
      ["Feature", "Status", "Cost"],
      ["Export", "Ready", "$0"],
      ["Sync", "Beta", "$12"],
    ]);
  });

  it("writes padded, aligned Markdown", () => {
    expect(serializeTable(parseTable(SAMPLE))).toBe(
      [
        "| Feature | Status | Cost |",
        "| :------ | :----: | ---: |",
        "| Export  | Ready  |   $0 |",
        "| Sync    |  Beta  |  $12 |",
      ].join("\n"),
    );
  });

  it("round-trips escaped pipes and keeps rows without outer pipes", () => {
    expect(splitRow("a \\| b | c")).toEqual(["a | b", "c"]);
    const m = parseTable("a | b\n--- | ---\nx \\| y | z");
    expect(m.rows[1]).toEqual(["x | y", "z"]);
    expect(serializeTable(m)).toContain("x \\| y");
    expect(parseTable(serializeTable(m))).toEqual(m);
  });

  it("never drops cells from long rows and pads short ones", () => {
    const m = parseTable("| a |\n| --- |\n| 1 | 2 |\n|");
    expect(m.rows).toEqual([
      ["a", ""],
      ["1", "2"],
      ["", ""],
    ]);
  });

  it("adds and removes rows and columns", () => {
    let m = parseTable(SAMPLE);
    m = insertRow(m, 1);
    expect(m.rows[1]).toEqual(["", "", ""]);
    m = deleteRow(m, 1);
    expect(m.rows.length).toBe(3);
    expect(deleteRow(m, 0)).toBe(m);
    m = insertColumn(m, 1);
    expect(m.align).toEqual(["left", null, "center", "right"]);
    expect(m.rows[0]).toEqual(["Feature", "", "Status", "Cost"]);
    m = deleteColumn(m, 1);
    expect(m.rows[0]).toEqual(["Feature", "Status", "Cost"]);
    expect(deleteColumn(parseTable("| a |\n| - |"), 0).align.length).toBe(1);
    expect(setAlign(m, 0, null).align[0]).toBe(null);
    expect(setCell(m, 1, 0, "a\nb").rows[1][0]).toBe("a b");
  });
});

describe("moving, duplicating and sorting", () => {
  it("moves rows but never the header", () => {
    const m = parseTable(SAMPLE);
    expect(moveRow(m, 2, -1).rows.map((r) => r[0])).toEqual(["Feature", "Sync", "Export"]);
    expect(moveRow(m, 1, -1)).toBe(m);
    expect(moveRow(m, 2, 1)).toBe(m);
  });

  it("moves columns with their alignment", () => {
    const m = moveColumn(parseTable(SAMPLE), 0, 1);
    expect(m.rows[0]).toEqual(["Status", "Feature", "Cost"]);
    expect(m.align).toEqual(["center", "left", "right"]);
    expect(moveColumn(m, 0, -1).rows).toEqual(m.rows);
  });

  it("duplicates a row or a column next to it", () => {
    const m = parseTable(SAMPLE);
    expect(duplicateRow(m, 1).rows.map((r) => r[0])).toEqual(["Feature", "Export", "Export", "Sync"]);
    expect(duplicateRow(m, 0)).toBe(m);
    const d = duplicateColumn(m, 2);
    expect(d.rows[1]).toEqual(["Export", "Ready", "$0", "$0"]);
    expect(d.align).toEqual(["left", "center", "right", "right"]);
  });

  it("sorts body rows naturally, empty cells last", () => {
    const m = parseTable("| n |\n| - |\n| $12 |\n|  |\n| $2 |\n| apple |\n| Banana |");
    expect(sortByColumn(m, 0).rows.map((r) => r[0])).toEqual(["n", "$2", "$12", "apple", "Banana", ""]);
    expect(sortByColumn(m, 0, true).rows.map((r) => r[0])).toEqual(["n", "Banana", "apple", "$12", "$2", ""]);
  });
});

describe("cell markup", () => {
  it("shows formatting with the marks hidden", () => {
    expect(renderInline("**bold** and `c<d`")).toBe(
      '<strong data-open="**" data-close="**">bold</strong> and <code class="cm-table-code" data-open="`" data-close="`">c&lt;d</code>',
    );
    expect(plainText("~~old~~ ==🟣hi== [site](https://x.y) $12 * 3 * 4")).toBe("old hi site $12 * 3 * 4");
    expect(renderInline("==🟣hi==")).toContain('class="cm-hl cm-hl-purple"');
  });

  it("maps shown offsets onto the Markdown and back", () => {
    const raw = "a **bc** d";
    const { text, map } = visibleText(parseInline(raw));
    expect(text).toBe("a bc d");
    // "bc" is shown at 2..4 and written at 4..6.
    expect(toRawStart(map, 2, raw.length)).toBe(4);
    expect(toRawEnd(map, 4)).toBe(6);
    expect(toVisible(map, 4)).toBe(2);
    expect(toVisible(map, 6)).toBe(4);
    expect(toRawStart(map, text.length, raw.length)).toBe(raw.length);
  });

  it("shows <br> as a line break counted as one character", () => {
    const raw = "one<br>**two**<br/>";
    const { text, map } = visibleText(parseInline(raw));
    expect(text).toBe("one\ntwo\n");
    expect(map[3]).toBe(3);
    expect(toRawStart(map, 4, raw.length)).toBe(9);
    expect(renderInline("a<br>b")).toBe("a\nb");
    expect(renderInline("a<br>")).toBe('a\n<br class="cm-cell-tail">');
  });

  it("reads nested and unclosed marks", () => {
    expect(plainText("***both*** **open")).toBe("both **open");
    expect(plainText("snake_case_name")).toBe("snake_case_name");
  });
});

describe("cell blocks", () => {
  it("round-trips tab-separated text", () => {
    const rows = [
      ["a", "b"],
      ["c\td", ""],
    ];
    expect(cellsToTsv(rows)).toBe("a\tb\nc d\t");
    expect(tsvToCells("a\tb\r\nc d\t\n")).toEqual([
      ["a", "b"],
      ["c d", ""],
    ]);
  });
});
