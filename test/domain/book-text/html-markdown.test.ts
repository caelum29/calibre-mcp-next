// The one HTML → Markdown converter (#472): Notes (#181) and a Book's Comments read Calibre's HTML
// through it. The Notes cases stay in test/domain/notes/note-html.test.ts; here, a Comments sample.
import { describe, expect, it } from "vitest";
import { htmlMarkdown } from "../../../src/domain/book-text/html-markdown.js";
import { noteMarkdown } from "../../../src/domain/notes/note-html.js";

/** A blurb as a metadata download writes it: a list, a link, a script and an image. */
const comments =
  "<div><p>A <b>practical</b> guide.</p><ul><li>Types</li><li>Tests</li></ul>" +
  '<p>See <a href="https://example.com/book">the site</a>.</p><script>alert("x")</script>' +
  '<p><img src="https://example.com/cover.jpg"/>Read it <em>twice</em>.</p></div>';

describe("htmlMarkdown", () => {
  it("gives Comments as Markdown: emphasis, list items and the link kept, the script and the image dropped", () => {
    expect(htmlMarkdown(comments)).toBe(
      "A **practical** guide.\n- Types\n- Tests\nSee [the site](https://example.com/book).\nRead it *twice*.",
    );
  });

  it("is the converter Notes read their HTML with", () => {
    expect(noteMarkdown(comments)).toBe(htmlMarkdown(comments));
  });
});
