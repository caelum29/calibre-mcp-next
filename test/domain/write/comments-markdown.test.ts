// The Markdown a call writes as a Book's Comments (#515, ADR-0045): the mirror of the read view of #472.
// Each construct, the escaping of what is typed as text, the links the model may write, a clear, a value
// that always starts with `<` so Calibre returns it unchanged, and a round trip through the read view.
import { describe, expect, it } from "vitest";
import { htmlMarkdown } from "../../../src/domain/book-text/html-markdown.js";
import { commentsHtml } from "../../../src/domain/write/comments-markdown.js";

describe("commentsHtml", () => {
  it("writes each non-empty line as one paragraph", () => {
    expect(commentsHtml("First line.\n\nSecond line.")).toBe("<p>First line.</p>\n<p>Second line.</p>");
  });

  it("writes a run of - lines as one list", () => {
    expect(commentsHtml("Intro:\n- one\n- two\nAfter.")).toBe(
      "<p>Intro:</p>\n<ul><li>one</li><li>two</li></ul>\n<p>After.</p>",
    );
  });

  it("writes **bold** and *italic*", () => {
    expect(commentsHtml("A **bold** and *italic* claim.")).toBe("<p>A <b>bold</b> and <i>italic</i> claim.</p>");
  });

  it("writes http(s) and mailto links, the target's & escaped", () => {
    expect(commentsHtml("[site](https://example.org/a?b=1&c=2) and [mail](mailto:a@b.c)")).toBe(
      '<p><a href="https://example.org/a?b=1&amp;c=2">site</a> and <a href="mailto:a@b.c">mail</a></p>',
    );
  });

  it("writes emphasis inside a link's text", () => {
    expect(commentsHtml("[**Bold** site](https://x.org)")).toBe('<p><a href="https://x.org"><b>Bold</b> site</a></p>');
  });

  it("keeps a link with another scheme as literal text", () => {
    expect(commentsHtml("[x](javascript:alert(1)) and [f](ftp://example.org/f)")).toBe(
      "<p>[x](javascript:alert(1)) and [f](ftp://example.org/f)</p>",
    );
  });

  it("escapes <, >, & and quotes typed as text", () => {
    expect(commentsHtml(`Fish & chips <b>not bold</b> "quoted" 'single'`)).toBe(
      "<p>Fish &amp; chips &lt;b&gt;not bold&lt;/b&gt; &quot;quoted&quot; &#39;single&#39;</p>",
    );
  });

  it("stores HTML typed in the Markdown as text, never as markup", () => {
    expect(commentsHtml('<script>alert(1)</script>\n<img src="x" onerror="y">')).toBe(
      "<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>\n<p>&lt;img src=&quot;x&quot; onerror=&quot;y&quot;&gt;</p>",
    );
  });

  it("keeps an unpaired * as text", () => {
    expect(commentsHtml("5 * 3 = 15 and **not closed")).toBe("<p>5 * 3 = 15 and **not closed</p>");
  });

  it("trims each line and collapses its blanks, as the read view shows it", () => {
    expect(commentsHtml("  padded \t  line  \r\nnext")).toBe("<p>padded line</p>\n<p>next</p>");
  });

  it.each(["", "   ", " \n\t \r\n "])("is empty, a clear, for %j", (markdown) => {
    expect(commentsHtml(markdown)).toBe("");
  });

  it.each(["& first", "- item", "*a*", "[l](https://x.org)", "plain", "<p>typed</p>"])(
    "starts with < for %j, so Calibre returns it unchanged",
    (markdown) => {
      expect(commentsHtml(markdown).startsWith("<")).toBe(true);
    },
  );

  it.each([
    "A **bold** claim.",
    "Plot\nA **ghost** story in *London*.",
    "Intro:\n- one\n- two\nAfter.",
    `Fish & chips <b>not bold</b> "quoted" 'single'`,
    "[site](https://example.org/a?b=1&c=2) and [mail](mailto:a@b.c)",
    "[**Bold** site](https://x.org)",
    "Fish &amp; chips",
  ])("round-trips %j through the read view", (markdown) => {
    expect(htmlMarkdown(commentsHtml(markdown))).toBe(markdown);
  });
});

describe("commentsHtml emphasis edges", () => {
  it.each([
    ["a * b * c", "<p>a * b * c</p>"],
    ["*open *close", "<p>*open *close</p>"],
    ["****", "<p>****</p>"],
    ["**a ** b**", "<p><b>a ** b</b></p>"],
    ["*x* **y**", "<p><i>x</i> <b>y</b></p>"],
    ["*a **b** c*", "<p><i>a <b>b</b> c</i></p>"],
    ["**bold *it* end**", "<p><b>bold <i>it</i> end</b></p>"],
    ["**a*", "<p>*<i>a</i></p>"],
  ])("writes %j as %j", (markdown, html) => {
    expect(commentsHtml(markdown)).toBe(html);
  });
});
