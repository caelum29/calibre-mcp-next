// Domain seam (#515, ADR-0049): the Comments sanitiser, pure. It rebuilds HTML from tokens: the
// allow-list and the href rule, escaping, bare text and blank lines to <p>, unclosed tags closed and
// stray closers dropped, script and style removed with their content, what it removed named, a value
// that always starts with <, a corpus of known XSS vectors, and idempotence.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { sanitiseCommentsHtml } from "../../../src/domain/write/comments-html.js";

const html = (input: string): string => sanitiseCommentsHtml(input).html;
const removed = (input: string): string[] => sanitiseCommentsHtml(input).removed;

const ALLOWED = "p|br|hr|b|strong|i|em|u|s|sub|sup|ul|ol|li|a|h[1-6]|blockquote|pre|code|table|thead|tbody|tr|th|td";
const SAFE_TAG = new RegExp(`^<(?:/?(?:${ALLOWED})|a href="(?:https?|mailto):[^"<>]*")>$`);

/** Every piece of `output` a browser could run or style: a tag off the allow-list, an attribute, a stray < or ". */
function executableMarkup(output: string): string[] {
  const tags = output.match(/<[^>]*>/g) ?? [];
  const text = output.replaceAll(/<[^>]*>/g, "");
  return [...tags.filter((tag) => !SAFE_TAG.test(tag)), ...(/[<>"]/.test(text) ? [`text: ${text}`] : [])];
}

describe("sanitiseCommentsHtml: the allow-list", () => {
  it.each([
    "<p>a <b>b</b> <strong>c</strong> <i>d</i> <em>e</em> <u>f</u> <s>g</s> H<sub>2</sub>O x<sup>2</sup></p>",
    "<p>line one<br>line two</p><hr><p>after</p>",
    "<ul><li>one</li><li>two</li></ul><ol><li>first</li></ol>",
    "<h1>a</h1><h2>b</h2><h3>c</h3><h4>d</h4><h5>e</h5><h6>f</h6>",
    "<blockquote><p>quoted</p></blockquote><pre><code>x = 1</code></pre>",
    "<table><thead><tr><th>Year</th></tr></thead><tbody><tr><td>1843</td></tr></tbody></table>",
  ])("keeps %s as it is", (input) => {
    expect(sanitiseCommentsHtml(input)).toEqual({ html: input, removed: [] });
  });

  it("writes each tag in lower case, and a self-closed br as <br>", () => {
    expect(html("<P>One<BR/>Two</P>")).toBe("<p>One<br>Two</p>");
  });

  it("removes an element off the list and keeps its text", () => {
    expect(sanitiseCommentsHtml("<div><p>A <span>ghost</span> story.</p></div>")).toEqual({
      html: "<p>A ghost story.</p>",
      removed: ["<div>", "<span>"],
    });
  });

  it("drops every attribute of an allowed element but a link's href, naming each", () => {
    expect(sanitiseCommentsHtml('<p class="description" style="color:red" onclick="go()">Text</p>')).toEqual({
      html: "<p>Text</p>",
      removed: ["class=", "style=", "onclick="],
    });
  });
});

describe("sanitiseCommentsHtml: links", () => {
  it("keeps an http, https or mailto href, quoted the same way whatever the input's quotes", () => {
    expect(
      html(
        "<p><a href='http://example.org'>x</a> <a href=https://example.org/a>y</a> <a href=\"mailto:me@example.org\">z</a></p>",
      ),
    ).toBe(
      '<p><a href="http://example.org">x</a> <a href="https://example.org/a">y</a> <a href="mailto:me@example.org">z</a></p>',
    );
  });

  it("keeps the entities of an href escaped and decodes the ones that spell its scheme", () => {
    expect(html('<p><a href="&#104;ttps://example.org/?q=&quot;a&quot;&amp;b=1">q</a></p>')).toBe(
      '<p><a href="https://example.org/?q=&quot;a&quot;&amp;b=1">q</a></p>',
    );
  });

  it("drops a javascript: href and keeps the link's text, naming the scheme", () => {
    expect(sanitiseCommentsHtml('<p><a href="javascript:alert(1)">x</a></p>')).toEqual({
      html: "<p><a>x</a></p>",
      removed: ["href=javascript:"],
    });
  });

  it("drops a relative href, which names no scheme", () => {
    expect(sanitiseCommentsHtml('<p><a href="/books/1">x</a></p>')).toEqual({
      html: "<p><a>x</a></p>",
      removed: ["href="],
    });
  });

  it("drops a link's other attributes and keeps its href", () => {
    expect(sanitiseCommentsHtml('<p><a href="https://example.org" title="t" onclick="go()">x</a></p>')).toEqual({
      html: '<p><a href="https://example.org">x</a></p>',
      removed: ["title=", "onclick="],
    });
  });
});

describe("sanitiseCommentsHtml: text", () => {
  it("escapes <, >, a bare & and both quotes in text", () => {
    expect(html(`<p>a < b & c > d "q" 'r'</p>`)).toBe("<p>a &lt; b &amp; c &gt; d &quot;q&quot; &#39;r&#39;</p>");
  });

  it("keeps a character reference as it is", () => {
    expect(html("<p>Fish &amp; chips&nbsp;now &#169; &#xA9;</p>")).toBe(
      "<p>Fish &amp; chips&nbsp;now &#169; &#xA9;</p>",
    );
  });

  it("wraps text with no allowed tag in <p>", () => {
    expect(html("Plain text with no tag.")).toBe("<p>Plain text with no tag.</p>");
  });

  it("makes each non-empty line of text with no allowed tag a <p>", () => {
    expect(html("First line\n\nSecond line\r\n  \nThird")).toBe("<p>First line</p><p>Second line</p><p>Third</p>");
  });

  it("stores Markdown literally", () => {
    expect(html("A **bold** claim.\n- item")).toBe("<p>A **bold** claim.</p><p>- item</p>");
  });

  it("wraps text and inline elements outside any block element in <p>", () => {
    expect(html("Intro <b>bold</b><ul><li>x</li></ul>tail")).toBe(
      "<p>Intro <b>bold</b></p><ul><li>x</li></ul><p>tail</p>",
    );
  });

  it("ends a paragraph where a removed block element such as div ends", () => {
    expect(sanitiseCommentsHtml("<div>First</div><div>Second</div>")).toEqual({
      html: "<p>First</p><p>Second</p>",
      removed: ["<div>"],
    });
  });

  it("removes a tag in plain text and keeps the text around it", () => {
    expect(sanitiseCommentsHtml('<img src="cover.jpg">A tale.')).toEqual({
      html: "<p>A tale.</p>",
      removed: ["<img>"],
    });
  });
});

describe("sanitiseCommentsHtml: structure", () => {
  it("closes unclosed tags at the end", () => {
    expect(html("<p>open <b>bold")).toBe("<p>open <b>bold</b></p>");
  });

  it("drops stray closing tags", () => {
    expect(sanitiseCommentsHtml("<p>a</b></p></i>")).toEqual({ html: "<p>a</p>", removed: [] });
  });

  it("closes the elements left open inside one that closes", () => {
    expect(html("<b><i>x</b>y</i>")).toBe("<p><b><i>x</i></b>y</p>");
  });

  it("removes script and style with their content, an unclosed script up to the end", () => {
    expect(
      sanitiseCommentsHtml("<p>x</p><script>alert(1)</script><style>p{color:red}</style><p>y</p><script>alert(2)"),
    ).toEqual({ html: "<p>x</p><p>y</p>", removed: ["<script>", "<style>"] });
  });

  it("removes an HTML comment, naming it", () => {
    expect(sanitiseCommentsHtml("<p>a<!-- note -->b</p>")).toEqual({ html: "<p>ab</p>", removed: ["<!-- -->"] });
  });

  it("names each removed item once, in the order first met", () => {
    expect(removed('<p class="a"><img src="1"><img src="2" class="b">x</p><img>')).toEqual(["class=", "<img>"]);
  });

  it("gives nothing for input with nothing to keep", () => {
    expect(sanitiseCommentsHtml("<script>alert(1)</script>")).toEqual({ html: "", removed: ["<script>"] });
  });
});

/** Known XSS vectors (OWASP's filter evasion cheat sheet, html5sec.org, mXSS reports). */
const XSS_CORPUS = [
  "<script>alert(1)</script>",
  "<SCRIPT SRC=http://xss.rocks/xss.js></SCRIPT>",
  "<ScRiPt>alert(1)</sCrIpT>",
  '<SCRIPT/XSS SRC="http://xss.rocks/xss.js"></SCRIPT>',
  String.raw`<<SCRIPT>alert("XSS");//\<</SCRIPT>`,
  "<SCRIPT SRC=http://xss.rocks/xss.js?< B >",
  "<scr<script>ipt>alert(1)</script>",
  '</TITLE><SCRIPT>alert("XSS");</SCRIPT>',
  "<IMG SRC=\"javascript:alert('XSS');\">",
  "<IMG SRC=JaVaScRiPt:alert('XSS')>",
  "<IMG SRC=`javascript:alert(\"RSnake says, 'XSS'\")`>",
  String.raw`<IMG """><SCRIPT>alert("XSS")</SCRIPT>"\>`,
  '<IMG SRC=/ onerror="alert(String.fromCharCode(88,83,83))"></img>',
  '<img src=x onerror="&#0000106&#0000097&#0000118&#0000097&#0000115&#0000099&#0000114&#0000105&#0000112&#0000116&#0000058alert(1)">',
  '<a onmouseover="alert(document.cookie)">xxs link</a>',
  "<p onmouseover=alert(1)>x</p>",
  '<P ONCLICK="alert(1)">x</P>',
  '<a href="javascript:alert(1)">x</a>',
  '<a href="  JAVASCRIPT:alert(1)">x</a>',
  '<a href="&#106;&#97;&#118;&#97;&#115;&#99;&#114;&#105;&#112;&#116;&#58;alert(1)">x</a>',
  '<a href="&#x6A&#x61&#x76&#x61&#x73&#x63&#x72&#x69&#x70&#x74&#x3A;alert(1)">x</a>',
  '<a href="&#0000106avascript:alert(1)">x</a>',
  '<a href="jav\tascript:alert(1)">x</a>',
  '<a href="jav&#x09;ascript:alert(1)">x</a>',
  '<a href="jav&#x0A;ascript:alert(1)">x</a>',
  '<a href=" &#14;  javascript:alert(1)">x</a>',
  '<a href="\u0001javascript:alert(1)">x</a>',
  '<a href="java&NewLine;script:alert(1)">x</a>',
  '<a href="javascript&colon;alert(1)">x</a>',
  '<a href="vbscript:msgbox(1)">x</a>',
  '<a href="data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==">x</a>',
  '<a href="https://ok" onclick="alert(1)">x</a>',
  '<a href="https://example.org/"onclick="alert(1)">x</a>',
  '<a href="https://ok&quot; onclick=&quot;alert(1)">x</a>',
  '<a href="https://ok/?a>b" onclick="alert(1)">x</a>',
  "<svg/onload=alert('XSS')>",
  "<svg><script>alert(1)</script></svg>",
  '<svg><a xlink:href="javascript:alert(1)"><text>x</text></a></svg>',
  "<math><mtext><table><mglyph><style><img src=x onerror=alert(1)>",
  '<math href="javascript:alert(1)">x</math>',
  '<iframe src="javascript:alert(1)"></iframe>',
  "<iframe src=http://xss.rocks/scriptlet.html <",
  '<iframe srcdoc="&lt;script&gt;alert(1)&lt;/script&gt;"></iframe>',
  '<object data="javascript:alert(1)"></object>',
  '<embed src="data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==">',
  "<!--<script>alert(1)</script>-->",
  "<!-- a --><script>alert(1)</script>",
  "<!-- unclosed <script>alert(1)</script>",
  "<![CDATA[<script>alert(1)</script>]]>",
  "<![CDATA[><script>alert(1)</script>]]>",
  '<noscript><p title="</noscript><img src=x onerror=alert(1)>">',
  '<p style="background:url(javascript:alert(1))">x</p>',
  "<div style=\"width: expression(alert('XSS'));\">x</div>",
  '<form action="javascript:alert(1)"><button>x</button></form>',
  '<meta http-equiv="refresh" content="0;url=javascript:alert(1)">',
  '<base href="javascript:alert(1)//">',
  '<link rel="stylesheet" href="javascript:alert(1)">',
  "<details open ontoggle=alert(1)>",
  '<video><source onerror="alert(1)"></video>',
  "<template><script>alert(1)</script></template>",
  "<textarea><script>alert(1)</script></textarea>",
  "<xmp><script>alert(1)</script></xmp>",
  '<BODY onload!#$%&()*~+-_.,:;?@[/|\\]^`=alert("XSS")>',
  '<?xml version="1.0"?><x onload="alert(1)">',
  "<!DOCTYPE html><p>x</p>",
  "<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>",
  "<p>x</p\u0000><script>alert(1)</script>",
];

describe("sanitiseCommentsHtml: known XSS vectors", () => {
  it.each(XSS_CORPUS)("leaves no executable markup of %s", (vector) => {
    expect(executableMarkup(html(vector))).toEqual([]);
  });
});

/** Strings built from the characters markup is made of, so that most of them hold tags. */
const markupish = fc
  .array(
    fc.constantFrom(
      "<",
      ">",
      "/",
      "=",
      '"',
      "'",
      "&",
      ";",
      "#",
      " ",
      "\n",
      "!--",
      "-->",
      "p",
      "b",
      "a",
      "script",
      "style",
      "img",
      "href",
      "onclick",
      "javascript:",
      "https:",
      "x",
    ),
  )
  .map((parts) => parts.join(""));

describe("sanitiseCommentsHtml: properties", () => {
  it("leaves no executable markup in any input", async () => {
    await fc.assert(
      fc.property(fc.oneof(markupish, fc.string()), (input) => executableMarkup(html(input)).length === 0),
    );
  });

  it("gives a value that starts with < or nothing", async () => {
    await fc.assert(fc.property(fc.oneof(markupish, fc.string()), (input) => /^(?:<|$)/.test(html(input))));
  });

  it("changes nothing when it sanitises its own output", async () => {
    await fc.assert(
      fc.property(fc.oneof(markupish, fc.string()), (input) => {
        const once = html(input);
        return html(once) === once;
      }),
    );
  });
});
