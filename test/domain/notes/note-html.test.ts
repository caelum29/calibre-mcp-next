// A Note's HTML as plain text (#181): the edges of the markup scan the adapter's recorded Notes do not reach.
import { describe, expect, it } from "vitest";
import { noteText } from "../../../src/domain/notes/note-html.js";

describe("noteText", () => {
  it.each([
    ["text after the last tag", "<p>Read Emma</p>first", "Read Emma\nfirst"],
    ["blanks at a line's ends", "<p>  Read  Emma  </p>", "Read Emma"],
    ["a self-closing script with attributes", '<p>Read<script src="x"/> Emma</p>', "Read Emma"],
    ["a closing tag of another element inside a style", "<style>p</p>x</style><p>Emma</p>", "Emma"],
    ["an opening tag of the same name inside a script", "<script><script>x</script><p>Emma</p>", "Emma"],
    ["a script never closed", "<p>Emma</p><script>alert(1)", "Emma"],
  ])("handles %s", (_name, html, text) => {
    expect(noteText(html)).toBe(text);
  });
});
