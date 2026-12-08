// PR #352 review (#341): a filename-slug re-import with an edition still matches its library
// copy. Ported from calibre-mcp test/tools/add-book.dup-probe-341-review.test.ts (its domain part).
import { describe, expect, it } from "vitest";
import { matchAddedBook } from "../../../src/domain/book/add-probe.js";
import type { CandidateBook } from "../../../src/domain/book/normalize.js";

const book = (over: Partial<CandidateBook>): CandidateBook => ({
  id: 1,
  title: "",
  authors: [],
  identifiers: {},
  ...over,
});

const existing = book({ id: 210, title: "Learning Go, 2nd Edition", authors: ["Jon Bodner"] });
const matches = (slug: string): boolean => matchAddedBook(book({ id: 1270, title: slug }), [existing]) !== undefined;

describe("matchAddedBook — filename slugs (PR #352 review)", () => {
  it("should_match_a_dashed_slug_with_an_edition", () => {
    expect(matches("learning-go-2nd-edition")).toBe(true);
  });

  it("should_match_an_underscored_slug_with_an_edition", () => {
    expect(matches("learning_go_2nd_edition")).toBe(true);
  });

  it("should_keep_a_slug_of_another_edition_apart", () => {
    expect(matches("learning-go-1st-edition")).toBe(false);
  });

  it("should_leave_a_spaced_title_with_a_dot_alone", () => {
    const node = book({ id: 5, title: "Node.js Design Patterns", authors: ["Mario Casciaro"] });
    expect(matchAddedBook(book({ id: 6, title: "Node.js Design Patterns" }), [node])?.of).toEqual([5]);
  });
});

describe("matchAddedBook — the book itself (#341)", () => {
  it("should_not_match_the_book_against_itself", () => {
    const dune = book({ id: 5, title: "Dune", authors: ["Frank Herbert"] });
    expect(matchAddedBook(dune, [dune])).toBeUndefined();
  });
});
