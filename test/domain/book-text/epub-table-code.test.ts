// #1047: Calibre puts one backslash before every pipe in a table cell of an EPUB, in a code span too.
// The Book text keeps the code the book has. The raw lines are what ebook-convert 9.22.0 writes for a
// small invented EPUB.
// The rows that only frame one span, the long row and the fence case are written by hand.
import { describe, expect, it } from "vitest";
import { normaliseText, ruleSetsFor } from "../../../src/domain/book-text/normalise.js";
import { toRaw } from "../../../src/domain/book-text/offset-map.js";

const epub = (raw: string) => normaliseText(raw, ruleSetsFor("ebook-convert")).text;

// the book has x||y and a\|b in the header row and in the body row
const HEADER = String.raw`| ${"`x\\|\\|y`"}              | ${"`a\\\\|b`"}        |`;
const DELIMITER = "| --------------------- | -------------- |";
const BODY = String.raw`| ${"`x\\|\\|y`"}              | ${"`a\\\\|b`"}        |`;

const BOOK_ROW = String.raw`| x||y              | a\|b        |`;

describe("code in a table cell keeps its own pipes (#1047)", () => {
  it("loses one backslash before each pipe, in the header row and in a body row", () => {
    expect(epub(`${HEADER}\n${DELIMITER}\n${BODY}`)).toBe(`${BOOK_ROW}\n${DELIMITER}\n${BOOK_ROW}`);
  });

  it.each([
    ["in a quote", ["> ", "> ", "> "]],
    ["in a quote in a quote", ["> > ", "> > ", "> > "]],
    ["in a list item", ["+ ", "\t", "\t"]],
    ["in a numbered list item", ["1. ", "\t", "\t"]],
    ["in a list item in a quote", ["> + ", ">     ", ">     "]],
    // Calibre writes no blank line between the item before and the table
    ["after another list item", ["+ text one\n+ ", "\t", "\t"]],
  ])("%s", (_where, [first, second, third]) => {
    const table = (rows: readonly string[]) => `${first}${rows[0]}\n${second}${rows[1]}\n${third}${rows[2]}`;
    expect(epub(table([HEADER, DELIMITER, BODY]))).toBe(table([BOOK_ROW, DELIMITER, BOOK_ROW]));
  });

  it.each([
    ["a span that touches a word keeps its backticks", "word`p\\|q`word", "word`p|q`word"],
    ["a backslash of the book before two of them", "`e\\\\\\|f`", String.raw`e\\|f`],
    ["a span that holds a backtick", "`` `\\|` ``", "`|`"],
    ["prose", String.raw`prose a\|b and c\\\|d`, String.raw`prose a|b and c\|d`],
  ])("%s", (_what, raw, book) => {
    expect(epub(`| h |\n| --- |\n| ${raw} |`)).toBe(`| h |\n| --- |\n| ${book} |`);
  });

  it("reads the line ends Calibre writes on Windows", () => {
    expect(epub("| h |\r\n| --- |\r\n| `a\\|b` |\r\n")).toBe("| h |\n| --- |\n| a|b |\n");
  });
});

describe("a code span outside a table keeps its backslash (#1047)", () => {
  it.each([
    ["in a paragraph", "Outside `a\\|b` done.", String.raw`Outside a\|b done.`],
    ["in a paragraph that starts with a pipe", "| starts `x\\|y` and `a|b`", String.raw`| starts x\|y and a|b`],
    // a paragraph with line breaks: its lines end with two spaces, as no table row does
    [
      "in a paragraph that looks like a table with line breaks",
      "| pipe line `x\\|y`  \n| --- | --- |  \n| `x\\|y` |",
      "| pipe line x\\|y\n| --- | --- |\n| x\\|y |",
    ],
    ["after the table has ended", "| h |\n| --- |\n\n| `a\\|b` |", "| h |\n| --- |\n\n| a\\|b |"],
    ["in the lines before a table's header", "`a\\|b`\n| h |\n| --- |", "a\\|b\n| h |\n| --- |"],
    [
      "in a paragraph with a line break whose last line looks like a delimiter row",
      "| Use `a\\|b`  \n| --- |",
      "| Use a\\|b\n| --- |",
    ],
    // the header row opens with a pipe
    ["under a line that only ends in a pipe", "a |\n| --- |\n`b\\|c`", "a |\n| --- |\nb\\|c"],
  ])("%s", (_where, raw, book) => {
    expect(epub(raw)).toBe(book);
  });
});

describe("the offsets around a removed backslash (#1047)", () => {
  it("lead back to the raw text on both sides of it", () => {
    const raw = "| h |\n| --- |\n| `x\\|\\|y` |";
    const { text, map } = normaliseText(raw, ruleSetsFor("ebook-convert"));
    const cell = text.indexOf("x||y");
    // x, the first pipe, the second pipe, y
    expect([0, 1, 2, 3].map((at) => toRaw(map, cell + at))).toEqual([0, 2, 4, 5].map((at) => raw.indexOf("x") + at));
  });
});

describe("a long table (#1047)", () => {
  it("stays linear on a long row of pipes", () => {
    const row = `| \`${String.raw`\|`.repeat(100_000)}\` |`;
    const from = performance.now();
    const text = epub(`| h |\n| --- |\n${row}`);
    expect(performance.now() - from).toBeLessThan(1000);
    expect(text).toBe(`| h |\n| --- |\n| ${"|".repeat(100_000)} |`);
  });
});

describe("a fence under a line of prose (#1047)", () => {
  it("ends the paragraph, so no code span runs from the line into it", () => {
    const raw = "see ``` end\n```\n\\(a\\)\n```";
    expect(epub(raw)).toBe(raw);
  });
});
