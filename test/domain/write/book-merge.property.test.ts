// Properties of the plan of a Book merge (#493): it never drops or replaces a value the Target Book has, and
// it accounts for every Format of every Source Book, whatever the Books hold.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Book, CustomField } from "../../../src/domain/book/book.js";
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

const column = (over: Omit<CustomField, "name">): CustomField => ({ name: "Column", ...over });
const isEmpty = ({ datatype, value }: CustomField): boolean =>
  value === null || (Array.isArray(value) && value.length === 0) || (datatype === "rating" && value === 0);

/** One Book's custom columns, the same on every Book of a Library: one of each kind of merge rule. */
const customFields = fc
  .record({
    owned: some(null, true, false),
    progress: some(null, 0, 7),
    stars: some(null, 0, 2.5),
    read: some(null, "2026-02-28T22:00:00+00:00", "2025-11-01T22:00:00+00:00"),
    list: some(null, "Classics", "Maths"),
    genre: subset("Novel", "novel", "Classic"),
    review: some(null, "one", "two"),
  })
  .map(({ owned, progress, stars, read, list, genre, review }): CustomField[] => [
    column({ key: "#owned", datatype: "bool", value: owned }),
    column({ key: "#progress", datatype: "int", value: progress }),
    column({ key: "#stars", datatype: "rating", value: stars }),
    column({ key: "#read", datatype: "datetime", value: read }),
    column({ key: "#list", datatype: "series", value: list, ...(list !== null && { index: 2 }) }),
    column({ key: "#genre", datatype: "text", separator: ",", value: genre }),
    column({ key: "#review", datatype: "comments", value: review }),
    column({ key: "#label", datatype: "composite", value: "Emma ()" }),
  ]);

describe("mergePlan, for any custom columns (#495)", () => {
  const books = fc.tuple(customFields, fc.array(customFields, { minLength: 1, maxLength: 4 }));

  it("never replaces a value the Target Book has, only adds to a list or a long text", async () => {
    await fc.assert(
      fc.property(books, ([own, given]) => {
        const target = aBook({ id: 1, customFields: own });
        const sources = given.map((fields, i) => aBook({ id: i + 2, customFields: fields }));
        const { changes } = mergePlan(target, sources, null);
        expect(changes).not.toHaveProperty("#label");
        for (const field of own.filter((f) => !isEmpty(f) && f.key in changes)) {
          expect(["#genre", "#review"]).toContain(field.key);
          expect(changes[field.key]).toEqual(
            Array.isArray(field.value)
              ? expect.arrayContaining(field.value)
              : expect.stringContaining(`${field.value}`),
          );
        }
      }),
    );
  });

  it("fills every empty column some Source Book has a value in", async () => {
    await fc.assert(
      fc.property(books, ([own, given]) => {
        const target = aBook({ id: 1, customFields: own });
        const sources = given.map((fields, i) => aBook({ id: i + 2, customFields: fields }));
        const { changes } = mergePlan(target, sources, null);
        const fillable = own.filter(
          (field) =>
            field.datatype !== "composite" &&
            isEmpty(field) &&
            given.some((fields) => fields.some((f) => f.key === field.key && !isEmpty(f))),
        );
        expect(Object.keys(changes)).toEqual(expect.arrayContaining(fillable.map(({ key }) => key)));
      }),
    );
  });
});
