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

describe("where a code block starts and ends (#1019)", () => {
  const CODE = String.raw`f\(x\) &lt;`;

  it.each([
    ["after the list of a quote has ended", `> + Item\n>\n> Text\n>\n>     ${CODE}`],
    ["after a nested list of a quote went back a level", `> + A\n>     + B\n>\n>     Of A\n>\n>         ${CODE}`],
    ["in a new inner quote, after one that ended in a list", `> > + Item\n>\n> >     ${CODE}`],
    ["in a fence nobody closes", `\`\`\`\n${CODE}`],
    ["in a fence that holds a line with an info string", `\`\`\`\n\`\`\`js\n${CODE}\n\`\`\``],
  ])("is code %s", (_where, raw) => {
    expect(epub(raw)).toBe(raw);
  });

  it("ends a fence on a line with trailing spaces", () => {
    expect(epub("```\n\\(a\\)\n```  \n\\(b\\)")).toBe("```\n\\(a\\)\n```  \n(b)");
  });

  // #1046: Calibre writes no tilde fence, so such a line is the book's own text
  it("takes a line of tildes with a backtick behind it for prose", () => {
    expect(epub(`~~~ \`a\n${CODE}\n~~~`)).toBe("~~~ `a\nf(x) <\n~~~");
  });

  it("reads the line ends Calibre writes on Windows", () => {
    expect(epub("> + Item\r\n>\r\n>     Text \\(a\\)\r\n\r\n    f\\(x\\)\r\n")).toBe(
      "> + Item\n>\n>     Text (a)\n\n    f\\(x\\)\n",
    );
  });
});

describe("the edges of code spans (#1019)", () => {
  it.each([
    ["three backticks that open a line", "```a``b``` \\(c\\)\n\n\\(d\\)", "a``b (c)\n\n(d)"],
    ["a space at the end only", "see `x = ` now", "see x =  now"],
    ["a space at the start only", "see ` = x` now", "see  = x now"],
    ["nothing but a space", "see ` ` now", "see   now"],
  ])("%s", (_what, raw, book) => {
    expect(epub(raw)).toBe(book);
  });

  it("never run from one paragraph into the next", () => {
    expect(epub("a ` b\n\n\\(c\\) ` d")).toBe("a ` b\n\n(c) ` d");
  });

  it("stays linear on a long run of backslashes", () => {
    const from = performance.now();
    epub("\\".repeat(200_000));
    expect(performance.now() - from).toBeLessThan(1000);
  });
});

describe("an escaped # (#1019)", () => {
  it("is unescaped in the middle of a line, and stays escaped where it opens one", () => {
    const rest = "and more words ".repeat(8).trim();
    expect(epub(String.raw`C\# ${rest}`)).toBe(`C# ${rest}`);
    expect(epub(String.raw`\# ${rest}`)).toBe(String.raw`\# ${rest}`);
  });
});
