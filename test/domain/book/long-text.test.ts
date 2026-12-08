// The display rule for Calibre's long text (#472): a Book's Comments and a custom column of datatype
// comments. HTML becomes Markdown, a column Calibre interprets as Markdown or plain text shows as it
// is, and one over 6,000 chars is cut with a mark that links to the whole text.
import { describe, expect, it } from "vitest";
import { shownLongText } from "../../../src/domain/book/long-text.js";

const link = "http://localhost:8080/#book_id=42&library_id=My_Books&panel=book_details";

describe("shownLongText", () => {
  it("gives HTML as Markdown", () => {
    expect(shownLongText("<p>A <b>practical</b> guide.</p><script>alert(1)</script>", "html", link)).toBe(
      "A **practical** guide.",
    );
  });

  it.each(["markdown", "long-text", "short-text"] as const)(
    "shows a column Calibre interprets as %s as it is",
    (form) => {
      const value = "**Dense** but <clear>;\n\n  do the exercises.";
      expect(shownLongText(value, form, link)).toBe(value);
    },
  );

  it.each([
    ["no text", "", "html"],
    ["HTML with nothing to read", '<p><img src="x.jpg"/></p>', "html"],
    ["blanks only", " \n ", "markdown"],
  ] as const)("gives null for %s", (_name, value, form) => {
    expect(shownLongText(value, form, link)).toBeNull();
  });

  it("keeps exactly 6,000 chars whole", () => {
    const value = "a".repeat(6000);
    expect(shownLongText(value, "markdown", link)).toBe(value);
  });

  it("counts the Markdown, not the HTML it came from", () => {
    expect(shownLongText(`<p><span class="x"></span>${"a".repeat(6000)}</p>`, "html", link)).toBe("a".repeat(6000));
  });

  it("cuts a longer text at 6,000 chars, the mark with its whole length and the web UI link inside the value", () => {
    const value = "a".repeat(6000) + "b".repeat(1234);
    expect(shownLongText(value, "markdown", link)).toBe(
      `${"a".repeat(6000)}… [cut at 6,000 of 7,234 chars; the whole text in Calibre: ${link}]`,
    );
  });

  it("counts and cuts whole characters, never half of one", () => {
    const value = "😀".repeat(6001);
    expect(shownLongText(value, "short-text", link)).toBe(
      `${"😀".repeat(6000)}… [cut at 6,000 of 6,001 chars; the whole text in Calibre: ${link}]`,
    );
  });
});
