// PR #352 review (#341): a filename-slug re-import with an edition still matches its library
// copy. Ported from calibre-mcp test/tools/add-book.dup-probe-341-review.test.ts (its domain part).
import { describe, expect, it } from "vitest";
import { matchAddedBook, pickSkippedMatch } from "../../../src/domain/book/add-probe.js";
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

// #809: the title Calibre's own check compared keeps "+" and drops "<" and ">".
describe("pickSkippedMatch — symbols", () => {
  it("should_tell_a_title_with_a_symbol_from_one_without", () => {
    const both = [book({ id: 4, title: "C Primer" }), book({ id: 5, title: "C++ Primer" })];
    expect(pickSkippedMatch("C++ Primer", both)).toBe(5);
  });

  it("should_count_digits_but_not_case_and_punctuation", () => {
    const parts = [book({ id: 1, title: "dune - part 1" }), book({ id: 2, title: "Dune: Part 2" })];
    expect(pickSkippedMatch("Dune: Part 1", parts)).toBe(1);
    expect(pickSkippedMatch("Ёлка", [book({ id: 3, title: "Елка" })])).toBe(3);
  });

  it("should_not_count_angle_brackets", () => {
    expect(pickSkippedMatch("The video Element", [book({ id: 6, title: "The <video> Element" })])).toBe(6);
  });

  // #811: "#" is Unicode punctuation, but part of a title.
  it("should_tell_c_sharp_from_c", () => {
    const both = [book({ id: 7, title: "C Primer" }), book({ id: 8, title: "C# Primer" })];
    expect([pickSkippedMatch("c#  primer", both), pickSkippedMatch("C Primer", both)]).toEqual([8, 7]);
  });
});
