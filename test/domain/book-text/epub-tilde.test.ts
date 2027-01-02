// #1046: a line of tildes in an EPUB is text of the book. Calibre writes no fence (a `<pre>` is
// indented by four spaces), so the EPUB rules go on after such a line. The raw lines are what
// ebook-convert 9.22.0 writes for a small invented EPUB.
import { describe, expect, it } from "vitest";
import { normaliseText, ruleSetsFor } from "../../../src/domain/book-text/normalise.js";

const epub = (raw: string) => normaliseText(raw, ruleSetsFor("ebook-convert")).text;

const RAW = String.raw`&lt;div> and a\_b \(x\) *soft*`;
const BOOK = "<div> and a_b (x) soft";

describe("a line of tildes is text of the book (#1046)", () => {
  it.each([
    ["after one such line", `~~~\n\n${RAW}`, `~~~\n\n${BOOK}`],
    ["between two such lines", `~~~\n\n${RAW}\n\n~~~\n\n${RAW}`, `~~~\n\n${BOOK}\n\n~~~\n\n${BOOK}`],
    ["after one with text behind it", `~~~ text\n\n${RAW}`, `~~~ text\n\n${BOOK}`],
    ["after a longer one", `~~~~~\n\n${RAW}`, `~~~~~\n\n${BOOK}`],
    ["after one in a list item", `+ Item\n\n\t~~~\n\n\t${RAW}`, `+ Item\n\n\t~~~\n\n\t${BOOK}`],
    ["after one that opens a list item", `+ ~~~\n\n${RAW}`, `+ ~~~\n\n${BOOK}`],
    ["after one in a quote", `>\n> ~~~\n>\n> ${RAW}`, `>\n> ~~~\n>\n> ${BOOK}`],
  ])("%s", (_where, raw, book) => {
    expect(epub(raw)).toBe(book);
  });

  it("leaves a <pre> that holds such lines as it is", () => {
    const pre = String.raw`    ~~~
    kept \(k\) &lt; a\_b
    ~~~`;
    expect(epub(`${pre}\n\n${RAW}`)).toBe(`${pre}\n\n${BOOK}`);
  });
});
