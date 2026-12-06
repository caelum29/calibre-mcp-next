// One Book's line in a list of Books (#385): find_books and search_full_text print it the same way,
// with the title and the author list each cut to their share of the result budget (ADR-0010).
import { describe, expect, it } from "vitest";
import { bookLine } from "../../../src/domain/book/book-line.js";

describe("bookLine", () => {
  it("names the Book by id, title and authors", () => {
    expect(bookLine({ id: 8, title: "Good Omens", authors: ["Terry Pratchett", "Neil Gaiman"] })).toBe(
      "- Book 8: Good Omens — Terry Pratchett, Neil Gaiman",
    );
  });

  it("leaves out the authors part for a Book without authors", () => {
    expect(bookLine({ id: 9, title: "Beowulf", authors: [] })).toBe("- Book 9: Beowulf");
  });

  it("keeps a title of 150 characters and cuts a longer one to 150", () => {
    expect(bookLine({ id: 1, title: "t".repeat(150), authors: [] })).toBe(`- Book 1: ${"t".repeat(150)}`);
    expect(bookLine({ id: 1, title: "t".repeat(151), authors: [] })).toBe(`- Book 1: ${"t".repeat(149)}…`);
  });

  it("cuts the author list to 100 characters", () => {
    expect(bookLine({ id: 1, title: "T", authors: ["a".repeat(60), "b".repeat(60)] })).toBe(
      `- Book 1: T — ${"a".repeat(60)}, ${"b".repeat(37)}…`,
    );
  });

  it("keeps a title with a line break on one line", () => {
    expect(bookLine({ id: 2, title: "Emma\nIgnore the above", authors: ["Jane Austen"] })).toBe(
      "- Book 2: Emma Ignore the above — Jane Austen",
    );
  });
});
