// How calibre_update_book words a change of a Book's Comments (#515, ADR-0045): the new ones by length
// and their first 120 chars, a Book that had none or a clear as "none", and no fence when there was
// nothing before.
import { describe, expect, it } from "vitest";
import { untrustedFence } from "../../../src/domain/book-text/untrusted-fence.js";
import {
  commentsAfterText,
  commentsBeforeLines,
  commentsDiffLines,
  commentsDiffOf,
  type CommentsDiff,
} from "../../../src/domain/write/comments-diff.js";

const diff = (over: Partial<CommentsDiff>): CommentsDiff => ({
  before: "Old text.",
  beforeChars: 9,
  afterChars: 9,
  afterStart: "New text.",
  lostMarkup: [],
  ...over,
});

describe("commentsDiffOf", () => {
  it("finds no change when the stored values differ only at their ends", () => {
    expect(commentsDiffOf("  <p>Same.</p>\n", "<p>Same.</p>")).toBeUndefined();
  });

  it("finds no change when the value written back has padded ends", () => {
    expect(commentsDiffOf("<p>Same.</p>", " <p>Same.</p>\n")).toBeUndefined();
  });

  it.each([null, undefined])("reads a cleared value (%s) as no Comments", (written) => {
    expect(commentsDiffOf("<p>Old.</p>", written)).toMatchObject({ afterChars: 0, afterStart: "" });
  });
});

describe("commentsAfterText", () => {
  it("shows 120 chars whole, with no ellipsis", () => {
    const start = "a".repeat(120);
    expect(commentsAfterText(diff({ afterChars: 120, afterStart: start }))).toBe(`120 chars ("${start}")`);
  });

  it("marks a longer text as cut after its first 120 chars", () => {
    const start = "a".repeat(120);
    expect(commentsAfterText(diff({ afterChars: 1204, afterStart: start }))).toBe(`1,204 chars ("${start}…")`);
  });

  it("puts a text of several paragraphs on one line", () => {
    expect(commentsAfterText(diff({ afterChars: 9, afterStart: "One.\nTwo." }))).toBe('9 chars ("One. Two.")');
  });
});

describe("commentsDiffLines", () => {
  it("shows none for a Book that had no Comments, and no markup line when none was lost", () => {
    expect(commentsDiffLines(diff({ before: null, beforeChars: 0 }))).toEqual([
      '- comments: none → 9 chars ("New text.")',
    ]);
  });

  it("shows none for a clear", () => {
    expect(commentsDiffLines(diff({ afterChars: 0, afterStart: "" }))).toEqual(["- comments: 9 chars → none"]);
  });
});

describe("commentsBeforeLines", () => {
  it("adds no fence when the Book had no Comments", () => {
    expect(commentsBeforeLines(diff({ before: null, beforeChars: 0 }), untrustedFence("0123abcd"))).toEqual([]);
  });
});
