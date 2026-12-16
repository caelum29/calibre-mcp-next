// Mutation survivors of the Comments Field edit rule (#515): a clear names nothing removed, a value
// with only empty elements is refused as having no text, and the refusal texts.
import { describe, expect, it } from "vitest";
import { describeFieldRefusal, normaliseFieldEdits } from "../../../src/domain/write/field-edit-rules.js";

describe("normaliseFieldEdits: comments", () => {
  it("clears with an empty value and names nothing removed", () => {
    expect(normaliseFieldEdits({ comments: " \n " })).toEqual({
      ok: true,
      value: { comments: "", commentsRemoved: [] },
    });
  });

  it("refuses a value of empty elements only, naming nothing removed", () => {
    expect(normaliseFieldEdits({ comments: "<p> </p><hr>" })).toEqual({
      ok: false,
      error: { code: "invalid_input", reason: "empty_comments", removed: [] },
    });
  });

  it("leaves the other Fields' edits as they were when it sets no Comments", () => {
    expect(normaliseFieldEdits({ publisher: "Penguin" })).toEqual({ ok: true, value: { publisher: "Penguin" } });
  });
});

describe("describeFieldRefusal: comments", () => {
  it("says what the sanitiser removed when a value has no text once sanitised", () => {
    expect(
      describeFieldRefusal({ code: "invalid_input", reason: "empty_comments", removed: ["<script>", "<img>"] }),
    ).toBe(
      'comments has no text once sanitised: it removed <script>, <img>. Nothing was written, and the Comments stay as they were. Pass the text to keep, or "" to clear them.',
    );
  });

  it("names nothing removed when the sanitiser removed nothing", () => {
    expect(describeFieldRefusal({ code: "invalid_input", reason: "empty_comments", removed: [] })).toBe(
      'comments has no text once sanitised. Nothing was written, and the Comments stay as they were. Pass the text to keep, or "" to clear them.',
    );
  });

  it("shows the cut mark with the view's numbers", () => {
    expect(describeFieldRefusal({ code: "invalid_input", reason: "cut_comments" })).toBe(
      'comments holds the mark calibre_get_book puts where it cut a long text ("[cut at 6,000 of … chars; …]"): the text was shown cut, and writing it back would drop the rest. Read the whole Comments with calibre_get_book full_comments=true, then write them without the mark.',
    );
  });
});
