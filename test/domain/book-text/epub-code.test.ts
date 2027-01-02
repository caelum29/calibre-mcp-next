// #1019: code in an EPUB keeps its own text. Calibre writes a `<pre>` as a block indented by four
// spaces and escapes nothing in it or in a code span, so nothing there may be decoded or unescaped.
// The raw lines are what ebook-convert 9.22.0 writes for a small invented EPUB.
import { describe, expect, it } from "vitest";
import { normaliseText, ruleSetsFor } from "../../../src/domain/book-text/normalise.js";

const epub = (raw: string) => normaliseText(raw, ruleSetsFor("ebook-convert")).text;

describe("code from <pre> keeps its text (#1019)", () => {
  const CODE = String.raw`x = "&lt;b&gt;" /\(\d+\)/ a *b* **c** ` + "`d`";

  it.each([
    ["at the top level", `Text.\n\n    ${CODE}\n\nMore.`],
    ["in a list item", `+   Item\n\n\t    ${CODE}`],
    ["in a nested list item", `+   Item\n\n\t+   Inner\n\n\t\t    ${CODE}`],
    ["in a list item with a long number", `100. Item\n\n\t     ${CODE}`],
    ["in a quote", `> Text\n>\n>     ${CODE}\n>\n>     ${CODE}`],
    ["in a quote in a quote", `> Text\n>\n> > Inner\n> >\n> >     ${CODE}`],
    ["in a quote in a list item", `+ >     ${CODE}`],
    ["in a list item in a quote", `> +   Item\n>\n>         ${CODE}`],
  ])("%s", (_where, raw) => {
    expect(epub(raw)).toBe(raw);
  });

  it("does not take a fence inside it for the start of a fenced block", () => {
    expect(epub("    ```js\n    x\n\nAfter \\(it\\) &lt;b>")).toBe("    ```js\n    x\n\nAfter (it) <b>");
  });

  it("still loses trailing spaces, blank-line runs and token spacing", () => {
    expect(epub("    a    .    b    (    c    )  \n\n\n\n    d")).toBe("    a.b(c )\n\n    d");
  });
});

describe("prose that looks like code is still prose (#1019)", () => {
  const RAW = String.raw`Text \(a\) &lt;b> *c*`;
  const BOOK = "Text (a) <b> c";

  it.each([
    ["a paragraph indented with no-break spaces", `\u00A0\u00A0\u00A0\u00A0\u00A0${RAW}`, `     ${BOOK}`],
    ["a paragraph of a list item", `+   Item\n\n\t${RAW}`, `+   Item\n\n\t${BOOK}`],
    ["a paragraph of a nested list item", `+ One\n\t+ Two\n\n\t\t${RAW}`, `+ One\n\t+ Two\n\n\t\t${BOOK}`],
    ["a paragraph of a list item in a quote", `> + Item\n>\n>     ${RAW}`, `> + Item\n>\n>     ${BOOK}`],
  ])("%s", (_what, raw, book) => {
    expect(epub(raw)).toBe(book);
  });
});

describe("code spans keep their text and lose their delimiters (#1019)", () => {
  it.each([
    ["with an entity and an escape", String.raw`see ${"`"}&lt; \( *b*${"`"} now`, String.raw`see &lt; \( *b* now`],
    ["with a longer delimiter", "see ``a`&lt;b`` now", "see a`&lt;b now"],
    ["with the space Calibre pads", "see `` `q` `` now", "see `q` now"],
    ["with spaces of its own", "see `  pad  ` now", "see  pad  now"],
    ["over a line break", "see `one &lt;  \ntwo \\(` now", "see one &lt;\ntwo \\( now"],
    ["ending in a backslash", "see `t\\` and \\(u\\)", String.raw`see t\ and (u)`],
  ])("%s", (_what, raw, book) => {
    expect(epub(raw)).toBe(book);
  });

  it("keeps the delimiters next to a letter", () => {
    expect(epub("a ``b`c``d")).toBe("a ``b`c``d");
  });

  it("takes an escaped backtick for a character of the book", () => {
    expect(epub("a \\`&lt;b>\\` and \\``x`")).toBe("a `<b>` and `x");
  });
});
