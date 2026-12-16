// The display rule for Calibre's long text (#671, ADR-0049): a Book's Comments and a custom column of
// datatype comments. Shown as stored, HTML too; cut past 6,000 chars with a mark naming full_comments,
// whole on request up to 30,000.
import { describe, expect, it } from "vitest";
import { shownLongText } from "../../../src/domain/book/long-text.js";

const view = { full: false };
const whole = { full: true };
const more = "calibre_get_book with full_comments=true gives the whole text, up to 30,000 chars";
const ceiling = "the most calibre_get_book shows; the rest is only in Calibre";

describe("shownLongText", () => {
  it("gives HTML as stored, never as Markdown", () => {
    const value = '<p class="description">A <b>practical</b> guide.</p><table><tr><td>Types</td></tr></table>';
    expect(shownLongText(value, "html", view)).toBe(value);
  });

  it("gives HTML that holds only markup as stored too", () => {
    expect(shownLongText('<p><img src="x.jpg"/></p>', "html", view)).toBe('<p><img src="x.jpg"/></p>');
  });

  it.each(["markdown", "long-text", "short-text"] as const)(
    "shows a column Calibre interprets as %s as it is",
    (form) => {
      const value = "**Dense** but <clear>;\n\n  do the exercises.";
      expect(shownLongText(value, form, view)).toBe(value);
    },
  );

  it.each([
    ["no text", "", "html"],
    ["blanks only, as HTML", " \n\t ", "html"],
    ["blanks only, as Markdown", " \n ", "markdown"],
  ] as const)("gives null for %s", (_name, value, form) => {
    expect(shownLongText(value, form, view)).toBeNull();
    expect(shownLongText(value, form, whole)).toBeNull();
  });

  it("keeps exactly 6,000 chars whole", () => {
    const value = "a".repeat(6000);
    expect(shownLongText(value, "html", view)).toBe(value);
  });

  it("cuts 6,001 chars at 6,000, with a mark that names calibre_get_book and full_comments=true", () => {
    const value = "a".repeat(6001);
    expect(shownLongText(value, "html", view)).toBe(`${"a".repeat(6000)}… [cut at 6,000 of 6,001 chars; ${more}]`);
  });

  it("counts the stored HTML, tags included", () => {
    const value = `<p>${"a".repeat(6000)}</p>`;
    expect(shownLongText(value, "html", view)).toBe(`<p>${"a".repeat(5997)}… [cut at 6,000 of 6,007 chars; ${more}]`);
  });

  it("counts and cuts whole characters, never half of one", () => {
    const value = "😀".repeat(6001);
    expect(shownLongText(value, "short-text", view)).toBe(
      `${"😀".repeat(6000)}… [cut at 6,000 of 6,001 chars; ${more}]`,
    );
  });

  it("gives the whole text on request, up to exactly 30,000 chars", () => {
    const value = "a".repeat(30_000);
    expect(shownLongText(value, "html", whole)).toBe(value);
  });

  it("cuts 30,001 chars at 30,000 on request, with a mark that names the ceiling", () => {
    const value = "a".repeat(30_001);
    expect(shownLongText(value, "html", whole)).toBe(
      `${"a".repeat(30_000)}… [cut at 30,000 of 30,001 chars, ${ceiling}]`,
    );
  });

  it("never splits a character at the ceiling", () => {
    const value = "😀".repeat(30_001);
    expect(shownLongText(value, "markdown", whole)).toBe(
      `${"😀".repeat(30_000)}… [cut at 30,000 of 30,001 chars, ${ceiling}]`,
    );
  });
});
