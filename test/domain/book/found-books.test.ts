// Domain seam: the text of a page of found Books, for the cases the tool tests do not reach.
import { describe, expect, it } from "vitest";
import {
  describeInvalidCursor,
  formatFoundBooks,
  searchHint,
  type FoundBooks,
} from "../../../src/domain/book/found-books.js";

const page = (over: Partial<FoundBooks> = {}): FoundBooks => ({
  libraryId: "My_Books",
  query: "tags:python",
  total: 1,
  offset: 0,
  books: [{ id: 1, title: "Fluent Python", authors: ["Luciano Ramalho"] }],
  nextCursor: null,
  hint: null,
  ...over,
});

describe("formatFoundBooks", () => {
  it("says the last page is the last", () => {
    expect(formatFoundBooks(page(), 20)).toBe(
      "Showing 1 of 1 Book matching tags:python in Library My_Books (offset 0, Books 1–1):\n" +
        "- Book 1: Fluent Python — Luciano Ramalho\n" +
        "This is the last page.",
    );
  });

  it("numbers a later page from its offset", () => {
    const text = formatFoundBooks(page({ total: 45, offset: 40, books: [{ id: 9, title: "T", authors: ["A"] }] }), 20);
    expect(text.split("\n")[0]).toBe(
      "Showing 1 of 45 Books matching tags:python in Library My_Books (offset 40, Books 41–41):",
    );
  });

  it("tells a cursor past the end to start again, as Books may have gone since", () => {
    expect(formatFoundBooks(page({ total: 12, offset: 20, books: [] }), 20)).toBe(
      "No Books from offset 20 on: 12 Books matching tags:python in Library My_Books in all. Search again without a cursor.",
    );
  });

  it("leaves out the author part of a Book with no authors", () => {
    expect(formatFoundBooks(page({ books: [{ id: 2, title: "Anonymous", authors: [] }] }), 20)).toContain(
      "- Book 2: Anonymous\n",
    );
  });

  it("cuts a very long title, so one Book cannot fill the result budget", () => {
    const line = formatFoundBooks(page({ books: [{ id: 3, title: "x".repeat(5000), authors: ["A"] }] }), 20)
      .split("\n")
      .find((l) => l.startsWith("- Book 3"));
    expect(line).toBe(`- Book 3: ${"x".repeat(149)}… — A`);
  });
});

describe("searchHint", () => {
  const unclosed =
    'The expression has an unclosed quote ("), so Calibre searched the rest of it literally. Closed at the end, it reads tags:"detective"';

  it("points out an unclosed quote when nothing matched", () => {
    expect(searchHint('tags:"detective', 0)).toBe(unclosed);
  });

  it("says nothing when the quotes balance", () => {
    expect(searchHint('tags:"detective"', 0)).toBeNull();
  });

  it("says nothing when Books were found, as the literal search worked", () => {
    expect(searchHint('tags:"detective', 3)).toBeNull();
  });

  it("does not count a quote escaped with a backslash", () => {
    expect(searchHint(String.raw`title:"say \"hi\""`, 0)).toBeNull();
  });

  it("adds the hint as its own line after the empty result", () => {
    const text = formatFoundBooks(page({ query: 'tags:"detective', total: 0, books: [], hint: unclosed }), 20);
    expect(text).toBe(`0 Books matching tags:"detective in Library My_Books.\n${unclosed}`);
  });
});

describe("describeInvalidCursor", () => {
  it("names the library_id parameter for a cursor from another search", () => {
    expect(describeInvalidCursor({ code: "invalid_cursor", reason: "other_search" })).toBe(
      "This cursor continues a different search (another query or library_id). Pass only the cursor, or the same query and library_id it came from, or search again without one.",
    );
  });
});
