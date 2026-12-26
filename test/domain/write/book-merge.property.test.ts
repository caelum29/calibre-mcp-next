// Properties of the plan of a Book merge (#493): it never drops or replaces a value the Target Book has, and
// it accounts for every Format of every Source Book, whatever the Books hold.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Book } from "../../../src/domain/book/book.js";
import { mergePlan } from "../../../src/domain/write/book-merge.js";
import { aBook } from "../../fakes/builders.js";

const some = <T>(...values: T[]) => fc.constantFrom<T[]>(...values);
const subset = (...values: string[]) => fc.subarray(values, { minLength: 0 });

const bookFields = fc.record({
  title: some("Emma", "Unknown", "Emma: A Novel"),
  authors: some<string[]>([], ["Unknown"], ["Jane Austen"], ["J. Austen", "Anon"]),
  formats: subset("EPUB", "PDF", "MOBI"),
  tags: subset("Classic", "classic", "Novel", "To read"),
  rating: some(0, 3.5, 5),
  publisher: some(undefined, "Penguin", "Vintage"),
  published: some(undefined, "2003-01-15T22:00:00+00:00", "1998-06-01T21:00:00+00:00"),
  series: some(undefined, { name: "Austen", index: 4 }, { name: "Classics", index: 2 }),
  comments: some(undefined, "<p>one</p>", "<p>two</p>"),
  identifiers: some<Record<string, string>>({}, { isbn: "0141439513" }, { isbn: "9780141439518", doi: "d1" }),
});

function toBook(
  { publisher, published, series, comments, ...fields }: typeof bookFields extends fc.Arbitrary<infer T> ? T : never,
  id: number,
): Book {
  return aBook({
    id,
    ...fields,
    ...(publisher !== undefined && { publisher }),
    ...(published !== undefined && { published }),
    ...(series && { series }),
    ...(comments !== undefined && { comments }),
  });
}

/** A Target Book and one to four Source Books. */
const merge = fc
  .tuple(bookFields, fc.array(bookFields, { minLength: 1, maxLength: 4 }))
  .map(([into, from]) => ({ target: toBook(into, 1), sources: from.map((fields, i) => toBook(fields, i + 2)) }));

describe("mergePlan, for any Books", () => {
  it("changes a single-value Field only when the Target Book's is empty", async () => {
    await fc.assert(
      fc.property(merge, ({ target, sources }) => {
        const { changes } = mergePlan(target, sources, null);
        if (target.title !== "Unknown") expect(changes).not.toHaveProperty("title");
        if (target.authors.some((author) => author !== "Unknown")) expect(changes).not.toHaveProperty("authors");
        if (target.publisher !== undefined) expect(changes).not.toHaveProperty("publisher");
        if (target.rating > 0) expect(changes).not.toHaveProperty("rating");
        if (target.published !== undefined) expect(changes).not.toHaveProperty("pubdate");
        if (target.series !== undefined) expect(changes).not.toHaveProperty("series");
        expect(changes).not.toHaveProperty("languages");
      }),
    );
  });

  it("keeps every tag, identifier and Comment of the Target Book in what it writes", async () => {
    await fc.assert(
      fc.property(merge, ({ target, sources }) => {
        const {
          tags = target.tags,
          identifiers = target.identifiers,
          comments,
        } = mergePlan(target, sources, null).changes;
        expect(tags).toEqual(expect.arrayContaining(target.tags));
        expect(identifiers).toMatchObject(target.identifiers);
        if (comments !== undefined) expect(String(comments).startsWith(target.comments ?? "")).toBe(true);
      }),
    );
  });

  it("moves a Format the Target Book lacks exactly once, and drops every other copy", async () => {
    await fc.assert(
      fc.property(merge, ({ target, sources }) => {
        const { formats } = mergePlan(target, sources, null);
        const lacked = new Set(sources.flatMap((book) => book.formats).filter((f) => !target.formats.includes(f)));
        const moved = formats.filter((f) => f.action === "moves").map((f) => f.format);
        expect(moved.toSorted()).toEqual([...lacked].toSorted());
        expect(formats).toHaveLength(sources.flatMap((book) => book.formats).length);
      }),
    );
  });
});
