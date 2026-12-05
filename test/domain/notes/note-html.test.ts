// A Note's HTML as Markdown (#181): the emphasis, links and lists the human sees, and the edges of the
// markup scan the adapter's recorded Notes do not reach.
import { describe, expect, it } from "vitest";
import { noteMarkdown } from "../../../src/domain/notes/note-html.js";

describe("noteMarkdown", () => {
  it.each([
    ["text after the last tag", "<p>Read Emma</p>first", "Read Emma\nfirst"],
    ["blanks at a line's ends", "<p>  Read  Emma  </p>", "Read Emma"],
    ["a self-closing script with attributes", '<p>Read<script src="x"/> Emma</p>', "Read Emma"],
    ["a closing tag of another element inside a style", "<style>p</p>x</style><p>Emma</p>", "Emma"],
    ["an opening tag of the same name inside a script", "<script><script>x</script><p>Emma</p>", "Emma"],
    ["a script never closed", "<p>Emma</p><script>alert(1)", "Emma"],
    ["a comment holding a > and a tag", "<p>Emma<!-- a > b <p>secret</p> --></p>", "Emma"],
    ["a list item holding a paragraph", "<ul><li><p>Emma</p></li></ul>", "- Emma"],
    ["an image, which has no text", '<p>Emma<img src="/get-note-resource/xxh64/abc/lib"/></p>', "Emma"],
  ])("handles %s", (_name, html, text) => {
    expect(noteMarkdown(html)).toBe(text);
  });

  it.each([
    [
      "bold",
      "<p>Start with <b>Emma</b> and <strong>Persuasion</strong>.</p>",
      "Start with **Emma** and **Persuasion**.",
    ],
    ["italics", "<p><em>Emma</em> or <i>Persuasion</i></p>", "*Emma* or *Persuasion*"],
    ["a list", "<ul><li>Emma</li><li>Persuasion</li></ul>", "- Emma\n- Persuasion"],
    [
      "a web link in double quotes",
      '<p>See <a href="https://janeausten.org/?a=1&amp;b=2">her site</a>.</p>',
      "See [her site](https://janeausten.org/?a=1&b=2).",
    ],
    ["a mail link in single quotes", "<a href='mailto:x@example.com'>write</a>", "[write](mailto:x@example.com)"],
    ["a bare link target", "<a class=x href=https://example.com>site</a>", "[site](https://example.com)"],
    ["a link target with blanks around it", '<a href=" https://example.com ">site</a>', "[site](https://example.com)"],
    [
      "a data-href before the href",
      '<a data-href="https://evil.example" href="https://real.example">x</a>',
      "[x](https://real.example)",
    ],
    [
      "a target with a bracket, a blank and an encoded newline",
      '<a href="https://example.com/a(b) c&#10;d">x</a>',
      "[x](https://example.com/a%28b%29%20c%0Ad)",
    ],
    ["a link the model cannot follow", '<a href="javascript:alert(1)">click</a> here', "click here"],
    ["a link without a target", "<a name=top>Top</a>", "Top"],
    ["a link closed with none open", "Top</a>", "Top"],
    [
      "a link inside a link",
      '<a href="https://a.example">one <a href="javascript:x">two</a> three</a>',
      "[one two three](https://a.example)",
    ],
  ])("gives %s as Markdown", (_name, html, markdown) => {
    expect(noteMarkdown(html)).toBe(markdown);
  });
});
