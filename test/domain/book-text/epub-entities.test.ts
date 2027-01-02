// #1019: Calibre 9.22 writes `&lt;`, `&amp;` and `&#61;` in the Markdown of an EPUB's prose, and
// `<!-- -->` between blocks and code spans. The Book text holds the characters the book has. The raw
// lines are what ebook-convert 9.22.0 writes for a small invented EPUB.
import { describe, expect, it } from "vitest";
import { normaliseText, ruleSetsFor } from "../../../src/domain/book-text/normalise.js";
import { toRaw } from "../../../src/domain/book-text/offset-map.js";

const epub = (raw: string) => normaliseText(raw, ruleSetsFor("ebook-convert")).text;
/** Where the first and the last character of `word` stand in `text`. */
const ends = (word: string, text: string) => [text.indexOf(word), text.indexOf(word) + word.length - 1];

describe("entities Calibre writes in prose (#1019)", () => {
  // the book has: <div> and &lt; and &#61; and =
  const RAW = String.raw`&lt;div> and &amp;lt; and &amp;\#61; and &#61;`;
  const BOOK = "<div> and &lt; and &#61; and =";

  it.each([
    ["prose", `Use ${RAW} here.`, `Use ${BOOK} here.`],
    ["a heading", `## Use ${RAW}`, `## Use ${BOOK}`],
    ["a list item", `+   Use ${RAW}`, `+   Use ${BOOK}`],
    ["a quote", `> Use ${RAW}`, `> Use ${BOOK}`],
    ["a table cell", `| Use ${RAW} | x |`, `| Use ${BOOK} | x |`],
  ])("are decoded in one pass in %s", (_where, raw, book) => {
    expect(epub(raw)).toBe(book);
  });

  it("decodes an equals sign that opens a line", () => {
    expect(epub("Line one  \n&#61;==")).toBe("Line one\n===");
  });

  it("decodes no other entity: Calibre writes none", () => {
    expect(epub("a &gt; b &#60; c &copy; d")).toBe("a &gt; b &#60; c &copy; d");
  });

  it("decodes only the Markdown of ebook-convert", () => {
    const backends = ["pdftotext", "ebook-convert:plain", "raw"] as const;
    expect(backends.map((backend) => normaliseText("a &lt;b>", ruleSetsFor(backend)).text)).toEqual(
      backends.map(() => "a &lt;b>"),
    );
  });
});

describe("the empty comment Calibre separates blocks and code spans with (#1019)", () => {
  it.each([
    ["between two code spans", "see `x`<!-- -->`y` now", "see xy now"],
    ["alone on a line", "+ one\n\n<!-- -->\n\n+ two", "+ one\n\n+ two"],
    ["after a list marker", "+   <!-- -->\n\n\t> quote", "+\n\n\t> quote"],
  ])("goes %s", (_where, raw, book) => {
    expect(epub(raw)).toBe(book);
  });

  it.each([
    ["in prose", String.raw`write <\!-- --> there`, "write <!-- --> there"],
    ["in prose, its tag escaped", "write &lt;!-- --> there", "write <!-- --> there"],
    ["in a code span", "write `<!-- -->` there", "write <!-- --> there"],
    ["in a code block", "    <!-- --> x", "    <!-- --> x"],
  ])("stays when the book itself has it %s", (_where, raw, book) => {
    expect(epub(raw)).toBe(book);
  });
});

describe("the Offset map over entities and removed markers (#1019)", () => {
  it("leads the text on both sides of each one back to the raw text", () => {
    const raw = "one&lt;two &amp;lt; three `four`<!-- -->`five` six ``sev`en`` eight\n\n<!-- -->\n\nnine&#61;ten";
    const { text, map } = normaliseText(raw, ruleSetsFor("ebook-convert"));
    expect(text).toBe("one<two &lt; three fourfive six sev`en eight\n\nnine=ten");
    const words = ["one", "two", "three", "four", "five", "six", "sev", "en", "eight", "nine", "ten"];
    expect(words.map((word) => ends(word, text).map((at) => toRaw(map, at)))).toEqual(
      words.map((word) => ends(word, raw)),
    );
  });
});

describe("no quadratic rule on entities and code spans (#1019)", () => {
  it.each([
    ["ampersands", "&".repeat(200_000)],
    ["backticks", "`".repeat(200_000)],
    ["single backticks", "` ".repeat(100_001)],
    ["tags", "<".repeat(200_000)],
    ["code spans and entities", "`x` &lt; ".repeat(50_000)],
    ["unclosed comments", "<!-- ".repeat(50_000)],
  ])("handles a long line of %s in under a second", (_what, raw) => {
    const from = performance.now();
    epub(raw);
    expect(performance.now() - from).toBeLessThan(1000);
  });
});
