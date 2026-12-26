// Properties of the one Duplicate rule (#487): the pair rule is symmetric, the Duplicate groups and
// their verdicts do not depend on the order the Books come in, and two Books naming different
// editions without a shared ISBN are never in one group, whatever unmarked Book is like both.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { splitEdition } from "../../../src/domain/book/edition.js";
import type { CandidateBook } from "../../../src/domain/book/normalize.js";
import { duplicateGroups, duplicateReason, pairVerdict } from "../../../src/domain/curation/duplicates.js";

const TITLES = [
  "Go",
  "go",
  "Go 2nd Edition",
  "Go, Second Edition",
  "Go 3rd Edition",
  "Go 3e",
  "Go: Basics",
  "go-2nd-edition",
  "Go 1st Edition",
  "Rust",
];
const ISBNS = [undefined, "", "0306406152", "9780306406157", "9781835088913"];
const PUBDATES = [undefined, "2019-01-01T00:00:00+00:00", "2024-05-01T00:00:00+00:00"];

const bookFields = fc.record({
  title: fc.constantFrom(...TITLES),
  authors: fc.constantFrom<string[]>(["A"], [], ["B"]),
  isbn: fc.constantFrom(...ISBNS),
  pubdate: fc.constantFrom(...PUBDATES),
});

type BookFields = typeof bookFields extends fc.Arbitrary<infer T> ? T : never;

function toBook(fields: BookFields, id: number): CandidateBook {
  const book: CandidateBook = { id, title: fields.title, authors: fields.authors, identifiers: {} };
  if (fields.isbn !== undefined) book.identifiers.isbn = fields.isbn;
  if (fields.pubdate !== undefined) book.pubdate = fields.pubdate;
  return book;
}

/** Books with ids 1…n. */
const library = fc.array(bookFields, { maxLength: 9 }).map((all) => all.map((fields, i) => toBook(fields, i + 1)));

const edition = (book: CandidateBook): number | undefined =>
  splitEdition(book.title.toLowerCase().replaceAll(/[-_.]+/g, " ")).edition;

const isbn13 = (book: CandidateBook): string | undefined =>
  ({ "0306406152": "9780306406157" })[book.identifiers.isbn ?? ""] ?? (book.identifiers.isbn || undefined);

/** Both Books name an edition, the editions differ, and they share no ISBN. */
function namedEditionsApart(a: CandidateBook, b: CandidateBook): boolean {
  const [ea, eb] = [edition(a), edition(b)];
  const sharedIsbn = isbn13(a) !== undefined && isbn13(a) === isbn13(b);
  return ea !== undefined && eb !== undefined && ea !== eb && !sharedIsbn;
}

describe("the Duplicate rule (properties)", () => {
  it("should_be_symmetric", async () => {
    await fc.assert(
      fc.property(bookFields, bookFields, (x, y) => {
        const [a, b] = [toBook(x, 1), toBook(y, 2)];
        expect([duplicateReason(a, b), pairVerdict(a, b)]).toEqual([duplicateReason(b, a), pairVerdict(b, a)]);
      }),
    );
  });

  it("should_group_the_same_whatever_order_the_books_come_in", async () => {
    await fc.assert(
      fc.property(
        library.chain((books) => fc.tuple(fc.constant(books), fc.shuffledSubarray(books, { minLength: books.length }))),
        ([books, shuffled]) => {
          expect(duplicateGroups(shuffled)).toEqual(duplicateGroups(books));
        },
      ),
    );
  });

  it("should_never_put_two_named_editions_without_a_shared_isbn_in_one_group", async () => {
    await fc.assert(
      fc.property(library, (books) => {
        const pairs = duplicateGroups(books).flatMap((g) =>
          g.books.flatMap((a) => g.books.map((b) => [a, b] as const)),
        );
        expect(pairs.filter(([a, b]) => namedEditionsApart(a, b))).toEqual([]);
      }),
    );
  });
});
