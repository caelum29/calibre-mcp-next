// The Duplicate rule on titles that number a volume, book or part of one work (#862): two different
// numbers of one kind keep the Books apart wherever the title holds them, in an aside or after the
// edition phrase too, while a title without a number and a shared ISBN are judged as before.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { CandidateBook } from "../../../src/domain/book/normalize.js";
import { duplicateGroups, duplicateReason, pairVerdict } from "../../../src/domain/curation/duplicates.js";

const titled = (id: number, title: string, isbn?: string): CandidateBook => ({
  id,
  title,
  authors: ["Voltaire"],
  identifiers: isbn === undefined ? {} : { isbn },
});

/** The three answers of the rule on two Books by one author with these titles. */
function judged(a: string, b: string) {
  const [x, y] = [titled(1, a), titled(2, b)];
  return [duplicateReason(x, y), pairVerdict(x, y), idsOf([x, y])];
}

const idsOf = (books: CandidateBook[]) => duplicateGroups(books).map((group) => group.books.map(({ id }) => id));

const APART = [undefined, "different", []];
const COPIES = ["title", "same", [[1, 2]]];

describe("the Duplicate rule on numbered volumes (#862)", () => {
  it.each([
    ["Candide (Book 1)", "Candide (Book 2)"],
    ["Candide, 3rd Edition, Volume 1", "Candide, 3rd Edition, Volume 2"],
    ["Candide [Vol. I]", "Candide [Vol. II]"],
    ["Кандід (Том 1)", "Кандід (Том 2)"],
  ])("should_tell_%s_from_%s", (a, b) => {
    expect(judged(a, b)).toEqual(APART);
  });

  it.each([
    ["Candide (Part One)", "Candide (Part Two)"],
    ["Candide (Volume 1)", "Candide (Vol 10)"],
    ["Кандид (Книга 1)", "Кандид (Книга 2)"],
    ["Кандид (Часть I)", "Кандид (Часть IV)"],
    ["Кандід (Частина 1)", "Кандід (Частина 2)"],
    // a Ukrainian keyboard types the Roman numerals I and X with Cyrillic letters
    ["Кандід (Том І)", "Кандід (Том ІІ)"],
    ["Кандід (Том Х)", "Кандід (Том ІХ)"],
  ])("should_read_each_kind_and_number_form_of_%s_and_%s", (a, b) => {
    expect(judged(a, b)).toEqual(APART);
  });

  it.each([
    ["Candide: Volume 1", "Candide (Volume 2)"],
    ["Candide (Book 1, Part 1)", "Candide (Book 1, Part 2)"],
    ["Candide (Volume 1) (Complete Works, Volume 5)", "Candide (Volume 2) (Complete Works, Volume 5)"],
    ["Candide, Volume 1", "Candide, Volume 2"],
    ["Candide", "Candide Volume 2"],
  ])("should_tell_%s_from_%s_wherever_the_number_is", (a, b) => {
    expect(judged(a, b)).toEqual(APART);
  });

  it.each([
    ["Candide (Volume 2)", "candide (volume 2)"],
    ["Candide [Vol. II]", "Candide (Volume 2)"],
    ["Candide (Book Two)", "Candide (Book 02)"],
    ["Кандід (Том ІІ)", "Кандід (Том 2)"],
    ["Candide, Volume 1", "Candide, Volume 1 (Complete Works, Volume 5)"],
  ])("should_find_the_copy_of_%s_titled_%s", (a, b) => {
    expect(judged(a, b)).toEqual(COPIES);
  });

  it.each([
    ["Dune", "Dune (Dune Chronicles, Book 1)"],
    ["Candide", "Candide (Book 2)"],
    ["Candide (Notebook 1)", "Candide (Notebook 2)"],
    ["Candide (Book club)", "Candide (Book 2)"],
  ])("should_judge_%s_and_%s_as_before_when_a_title_names_no_number", (a, b) => {
    expect(judged(a, b)).toEqual(COPIES);
  });

  // a title may number the work and the collection it is in, in either order
  it.each([
    ["Candide (Volume 2)", "Candide (Complete Works, Volume 5) (Volume 2)"],
    ["Candide (Volume 1) (Works, Volume 5)", "Candide (Works, Volume 5) (Volume 1)"],
    ["Candide (Volume 2) (Works, Volume 5)", "Candide (Works, Volume 5)"],
  ])("should_find_the_copy_of_%s_titled_%s_with_a_collection_number", (a, b) => {
    expect(judged(a, b)).toEqual(COPIES);
  });

  it("should_tell_two_volumes_apart_when_one_has_the_number_of_their_collection", () => {
    expect(judged("Candide (Volume 1) (Works, Volume 1)", "Candide (Volume 2) (Works, Volume 1)")).toEqual(APART);
  });

  it("should_not_read_the_ukrainian_and_as_the_numeral_one", () => {
    expect(judged("Кандід (Книга і фільм)", "Кандід (Книга 2)")).toEqual(COPIES);
  });

  it("should_never_join_two_numbers_through_a_book_that_names_none", () => {
    const books = [titled(1, "Candide"), titled(2, "Candide (Book 1)"), titled(3, "Candide (Book 2)")];
    expect(idsOf(books)).toEqual([[1, 2]]);
  });

  it("should_never_join_two_numbers_through_an_isbn_twin_with_another_title", () => {
    const books = [
      titled(1, "Candide (Book 1)"),
      titled(2, "Candide", "9780306406157"),
      titled(3, "Optimism (Book 2)", "9780306406157"),
    ];
    expect(idsOf(books)).toEqual([[2, 3]]);
  });

  it("should_call_two_numbers_with_one_isbn_duplicates", () => {
    const [x, y] = [
      titled(1, "Candide (Book 1)", "9780306406157"),
      titled(2, "Candide (Book 2)", "0306406152"),
    ] as const;
    expect([duplicateReason(x, y), pairVerdict(x, y), idsOf([x, y])]).toEqual(["isbn", "same", [[1, 2]]]);
  });

  it("should_group_only_one_number_whatever_order_the_books_come_in", async () => {
    const numberOf = new Map([
      ["Candide", 0],
      ["Candide (Book 1)", 1],
      ["Candide [Book I]", 1],
      ["Candide (Book 2)", 2],
      ["Candide, 1st Edition, Book Two", 2],
    ]);
    const library = fc
      .array(fc.constantFrom(...numberOf.keys()), { maxLength: 8 })
      .map((titles) => titles.map((title, at) => titled(at + 1, title)));
    const shuffled = library.chain((books) =>
      fc.tuple(fc.constant(books), fc.shuffledSubarray(books, { minLength: books.length })),
    );
    await fc.assert(
      fc.property(shuffled, ([books, mixed]) => {
        const groups = duplicateGroups(books);
        const numbers = groups.map(
          (group) => new Set(group.books.map(({ title }) => numberOf.get(title)).filter(Boolean)).size,
        );
        expect(Math.max(0, ...numbers)).toBeLessThan(2);
        expect(duplicateGroups(mixed)).toEqual(groups);
      }),
    );
  });
});
