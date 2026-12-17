// The excerpt rule of a Book's Comments (#680, ADR-0050): stored HTML to plain text, then its first 150 characters.
import { describe, expect, it } from "vitest";
import { commentsExcerpt } from "../../../src/domain/book/comments-excerpt.js";

const x = (n: number): string => "x".repeat(n);

describe("commentsExcerpt", () => {
  it.each([
    ["no Comments", undefined],
    ["empty Comments", ""],
    ["whitespace only", " \n\t "],
    ["tags with no text", "<div><p> </p><br></div>"],
    ["entities that are only spaces", "<p>&nbsp;&#160;</p>"],
    ["a script alone", "<script>alert(1)</script>"],
  ])("shows %s as no value", (_case, comments) => {
    expect(commentsExcerpt(comments)).toBe("no value");
  });

  it.each([
    ["plain text as it is", "A short tale.", "A short tale."],
    ["named entities decoded", "Fish &amp; chips, &quot;now&quot;", 'Fish & chips, "now"'],
    ["numeric entities decoded", "Mort &#8212; a tale of &#x44;eath", "Mort — a tale of Death"],
    ["an escaped tag as the text it is", "Uses &lt;b&gt; for bold", "Uses <b> for bold"],
    [
      "nested inline tags dropped, words kept whole",
      "<p>Death <b>takes <i>an</i></b> appren<em>tice</em>.</p>",
      "Death takes an apprentice.",
    ],
    ["a space between blocks", "<div><p>One</p><p>Two</p>three<br>four</div>", "One Two three four"],
    ["list items apart", "<ul><li>first</li><li>second</li></ul>", "first second"],
    ["a script dropped with its content", "<p>Before</p><script>alert(1)</script><p>after</p>", "Before after"],
    ["a style dropped with its content", "<style>p { color: red }</style><p>Text</p>", "Text"],
    ["an HTML comment dropped", "<p>Seen<!-- not seen --> text</p>", "Seen text"],
    ["a link as its text, no Markdown", '<b>Read</b> <a href="https://example.com">this</a>', "Read this"],
    ["runs of whitespace as one space", "  a \n\n b\t\tc&nbsp;&nbsp;d  ", "a b c d"],
  ])("gives %s", (_case, comments, excerpt) => {
    expect(commentsExcerpt(comments)).toBe(excerpt);
  });

  it.each([
    ["149 characters whole", x(149), x(149)],
    ["exactly 150 characters with no mark", x(150), x(150)],
    ["151 characters cut at 150 with the mark", x(151), `${x(150)}…`],
    ["a long text cut at 150", x(5000), `${x(150)}…`],
    ["the length of the text, not of the HTML", `<p class="${x(300)}"><b>${x(150)}</b></p>`, x(150)],
    ["the length after whitespace is collapsed", `${x(100)}${" ".repeat(200)}${x(49)}`, `${x(100)} ${x(49)}`],
    ["150 code points, a surrogate pair as one", `${x(149)}🐉`, `${x(149)}🐉`],
    ["a cut after a surrogate pair, never inside it", `${x(149)}🐉y`, `${x(149)}🐉…`],
  ])("gives %s", (_case, comments, excerpt) => {
    expect(commentsExcerpt(comments)).toBe(excerpt);
  });
});

describe("commentsExcerpt on HTML from the web", () => {
  it.each([
    [
      "Latin-1 letters by name",
      "Caf&eacute; &Eacute;mile, Fran&ccedil;ois, Stra&szlig;e, &uuml;ber",
      "Café Émile, François, Straße, über",
    ],
    [
      "typographic punctuation by name",
      "&ldquo;Mort&rdquo; &mdash; it&rsquo;s here&hellip; 1891&ndash;1892",
      "“Mort” — it’s here… 1891–1892",
    ],
    ["symbols by name", "&copy; 2004, &laquo;Candide&raquo;, 5&nbsp;&euro; &trade;", "© 2004, «Candide», 5 € ™"],
    ["a name it does not know as written", "a &nosuch; b", "a &nosuch; b"],
    ["an escaped reference decoded once", "write &amp;mdash; for a dash", "write &mdash; for a dash"],
    ["a numeric reference that names a surrogate as written", "a &#xD800; b", "a &#xD800; b"],
    [
      "the upper-case names HTML defines",
      "Tom &AMP; Jerry &LT;3 &GT; &QUOT;x&QUOT; &COPY; &REG;",
      'Tom & Jerry <3 > "x" © ®',
    ],
    ["a hex reference with a capital X", "&#X41;", "A"],
    ["a reference past the surrogates", "&#x1F409;", "🐉"],
    ["the last surrogate as written", "a &#xDFFF; b", "a &#xDFFF; b"],
    ["a reference to U+0000 as written", "a &#0; b", "a &#0; b"],
    ["the last code point", "a&#x10FFFF;", `a${String.fromCodePoint(0x10_ff_ff)}`],
    ["a reference past the last code point as written", "a &#x110000; b", "a &#x110000; b"],
    ["table cells apart", "<table><tr><td>Author</td><th>Pratchett</th></tr></table>", "Author Pratchett"],
    ["sections apart", "<section>One</section><article>Two</article>", "One Two"],
  ])("gives %s", (_case, comments, excerpt) => {
    expect(commentsExcerpt(comments)).toBe(excerpt);
  });
});
