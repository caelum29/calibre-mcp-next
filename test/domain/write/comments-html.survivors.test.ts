// Mutation survivors of the Comments sanitiser (#515): how it reads attributes (every separator, a
// bare name, a name ended by `/`), which ends of a link it trims, which references it decodes in an
// href, where loose text and line breaks start and end paragraphs, and the closing of nested elements.
import { describe, expect, it } from "vitest";
import { sanitiseCommentsHtml } from "../../../src/domain/write/comments-html.js";

const html = (input: string): string => sanitiseCommentsHtml(input).html;
const removed = (input: string): string[] => sanitiseCommentsHtml(input).removed;

describe("sanitiseCommentsHtml: attributes", () => {
  it.each([
    ["a tab", "\t"],
    ["a line feed", "\n"],
    ["a carriage return", "\r"],
    ["a form feed", "\f"],
    ["a space", " "],
  ])("reads %s as the space between two attributes", (_name, space) => {
    expect(sanitiseCommentsHtml(`<a href="https://example.org"${space}class="c">x</a>`)).toEqual({
      html: '<p><a href="https://example.org">x</a></p>',
      removed: ["class="],
    });
  });

  it("names an attribute with no value, and goes on to the next one", () => {
    expect(sanitiseCommentsHtml('<a download href="https://example.org" class="c">x</a>')).toEqual({
      html: '<p><a href="https://example.org">x</a></p>',
      removed: ["download=", "class="],
    });
  });

  it("ends an attribute name at a slash", () => {
    expect(removed('<p/class="c" hidden/>x</p>')).toEqual(["class=", "hidden="]);
  });

  it("drops an href with no value", () => {
    expect(sanitiseCommentsHtml("<a href>x</a>")).toEqual({ html: "<p><a>x</a></p>", removed: ["href="] });
  });

  it("keeps only the first href of a link", () => {
    expect(sanitiseCommentsHtml('<a href="https://one.example" href="https://two.example">x</a>')).toEqual({
      html: '<p><a href="https://one.example">x</a></p>',
      removed: ["href="],
    });
  });

  it("drops an href on any element but a link", () => {
    expect(sanitiseCommentsHtml('<p href="https://example.org">x</p>')).toEqual({
      html: "<p>x</p>",
      removed: ["href="],
    });
  });

  it("reads an unquoted value up to the next space, and an unclosed quote to the tag's end", () => {
    expect(html('<a href=https://example.org/a class=c>x</a><a href="https://example.org/b>y</a>')).toBe(
      '<p><a href="https://example.org/a">x</a><a href="https://example.org/b">y</a></p>',
    );
  });
});

describe("sanitiseCommentsHtml: link ends and references", () => {
  it("trims spaces and control characters from both ends of an href, and drops tabs and line breaks inside it", () => {
    expect(html('<a href=" \u0001https://exa\tmple.\norg/\r \u0001 ">x</a>')).toBe(
      '<p><a href="https://example.org/">x</a></p>',
    );
  });

  it("decodes decimal and hex references, in either case of x, and the named ones a scheme hides behind", () => {
    expect(html('<a href="&#104;&#X74;&#x74;ps&colon;//example.org/&lt;&gt;&apos;">x</a>')).toBe(
      '<p><a href="https://example.org/&lt;&gt;&#39;">x</a></p>',
    );
  });

  it("decodes a reference with no closing semicolon", () => {
    expect(html('<a href="&#104ttps://example.org">x</a>')).toBe('<p><a href="https://example.org">x</a></p>');
  });

  it("keeps a reference to no character as written, and decodes those at the edges of the range", () => {
    const input =
      '<a href="https://example.org/?q=&#0;&#xD7FF;&#xD800;&#xDFFF;&#xE000;&#x10FFFF;&#x110000;&bogus;">x</a>';
    expect(html(input)).toBe(
      `<p><a href="https://example.org/?q=&amp;#0;\u{D7FF}&amp;#xD800;&amp;#xDFFF;\u{E000}\u{10FFFF}&amp;#x110000;&amp;bogus;">x</a></p>`,
    );
  });

  it("names a removed link by its scheme in lower case", () => {
    expect(removed('<a href="JavaScript:go()">x</a><a href="tel:+100">y</a>')).toEqual([
      "href=javascript:",
      "href=tel:",
    ]);
  });
});

describe("sanitiseCommentsHtml: paragraphs", () => {
  it("keeps line breaks in text outside blocks of input that has allowed tags, in one paragraph", () => {
    expect(html("<p>a</p>\nloose\ntext")).toBe("<p>a</p>\n<p>loose\ntext</p>");
  });

  it("keeps spaces inside a paragraph of plain text, trimming them where each line ends", () => {
    expect(html("  one  two  \n  three  ")).toBe("<p>one  two</p><p>three</p>");
  });

  it("keeps the spaces at the end of text inside an element the input left open", () => {
    expect(html("<p>a  ")).toBe("<p>a  </p>");
  });

  it("trims the end of plain text that ends after a removed tag", () => {
    expect(html("a <foo>  ")).toBe("<p>a</p>");
  });

  it("starts a paragraph for an inline element outside a block, and closes it before the next block", () => {
    expect(html("<br><b>x</b><h2>y</h2><i>z</i>")).toBe("<p><br><b>x</b></p><h2>y</h2><p><i>z</i></p>");
  });

  it("closes the paragraph around loose text where hr starts", () => {
    expect(html("one<hr>two")).toBe("<p>one</p><hr><p>two</p>");
  });

  it("does not close a paragraph at a removed div while an inline element is open in it", () => {
    expect(html("<b>a<div>b</div>c</b>")).toBe("<p><b>abc</b></p>");
  });

  it("keeps an element the input closes after loose text inside it, not a paragraph of its own", () => {
    expect(html("<ul><li>a</li>tail</ul>")).toBe("<ul><li>a</li>tail</ul>");
  });

  it("closes each nested element once, the innermost first, when an outer one closes", () => {
    expect(html("<ul><li><b><i>x</ul><p>y</p></i></b>")).toBe("<ul><li><b><i>x</i></b></li></ul><p>y</p>");
  });

  it("closes a second element of the same name after the first closed", () => {
    expect(html("<p><b>a</b><b>b</b></b></p>")).toBe("<p><b>a</b><b>b</b></p>");
  });
});

describe("sanitiseCommentsHtml: more paragraphs and closers", () => {
  it.each([
    ["a carriage return", "a\rb"],
    ["a CRLF", "a\r\nb"],
  ])("reads %s in plain text as a line break", (_name, input) => {
    expect(html(input)).toBe("<p>a</p><p>b</p>");
  });

  it("keeps one paragraph of plain text around a removed tag, its spaces as they were", () => {
    expect(html('Hello <img src="x.jpg"> world')).toBe("<p>Hello  world</p>");
  });

  it("keeps one paragraph of plain text around a removed inline element", () => {
    expect(html("A <span>ghost</span> story")).toBe("<p>A ghost story</p>");
  });

  it("trims the whitespace around the blocks of the whole value", () => {
    expect(html("\n  <p>a</p>\n  ")).toBe("<p>a</p>");
  });

  it("drops a closer of an element that is not open, keeping the paragraph it sits in open", () => {
    expect(html("<p>a</i>b</p>")).toBe("<p>ab</p>");
  });

  it("drops a second closer of an element already closed, keeping the paragraph it sits in open", () => {
    expect(html("<p><b>x</b>y</b>z</p>")).toBe("<p><b>x</b>yz</p>");
  });

  it("ends a script at its first closing tag, not at another script tag that opens", () => {
    expect(html("<p>x</p><script>a<script>b</script><p>c</p>")).toBe("<p>x</p><p>c</p>");
  });

  it("looks for a script's closing tag only after it opens", () => {
    expect(html("</script><script>x</script><p>y</p>")).toBe("<p>y</p>");
  });
});

describe("sanitiseCommentsHtml: what is not an element", () => {
  it("keeps a < that starts no tag as text, and drops a declaration, a processing instruction and a bogus closer", () => {
    expect(sanitiseCommentsHtml("<p>1 < 2 > 0</p><!DOCTYPE html><?php echo 1 ?></ 3><p>x</p>")).toEqual({
      html: "<p>1 &lt; 2 &gt; 0</p><p>x</p>",
      removed: ["<!…>", "<?…>"],
    });
  });

  it("removes a style that closes and keeps what follows it", () => {
    expect(html("<style>p{}</style>after<script>x</script><p>end</p>")).toBe("<p>after</p><p>end</p>");
  });

  it("removes a script with content that looks like a closing tag of another element", () => {
    expect(html("<p>a</p><script>if (a</b>) {}</script><p>b</p>")).toBe("<p>a</p><p>b</p>");
  });

  it("removes a stray closing script tag, naming it", () => {
    expect(sanitiseCommentsHtml("<p>a</p></script>")).toEqual({ html: "<p>a</p>", removed: ["<script>"] });
  });
});

describe("sanitiseCommentsHtml: cost", () => {
  // a closer with no element of its name open used to search every open element: minutes at this size
  it("reads 100,000 open tags followed by 100,000 stray closers well within the test timeout", () => {
    const input = `${"<b>".repeat(100_000)}x${"</i>".repeat(100_000)}`;
    expect(html(input)).toBe(`<p>${"<b>".repeat(100_000)}x${"</b>".repeat(100_000)}</p>`);
  });
});
