// Port seam (#284, ADR-0039): createCategoryItems over FakeContentServer. One exact search of the
// item, with limit max(1, ids) (Calibre's total does not depend on it), then one Book summaries read
// of the first Book it finds, whose value equal to the name in any case is the Library spelling.
import { describe, expect, it } from "vitest";
import { createCategoryItems } from "../../src/app/category-items.js";
import type { Book } from "../../src/domain/book/book.js";
import type { ContentServerError } from "../../src/domain/content-server/content-server-error.js";
import { err } from "../../src/domain/kernel/result.js";
import type { CategoryField } from "../../src/domain/library/category-item.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";

const LIB = "test-library";
const timeout: ContentServerError = { code: "timeout", retryable: true, url: "http://localhost:8080", attempts: 1 };

function shelf(books: Book[], matches: Record<string, number[]>): FakeContentServer {
  return new FakeContentServer({
    info: { libraries: [aLibrary({ id: LIB, name: LIB })], defaultLibraryId: LIB },
    books: { [LIB]: books },
    matches: { [LIB]: matches },
  });
}

const book = (id: number, over: Partial<Book> = {}): Book => aBook({ id, title: `Title ${id}`, ...over });

/** Python on Books 9, 4 and 7, Calibre's order. */
const python = () =>
  shelf([book(4, { tags: ["Python"] }), book(7, { tags: ["Python"] }), book(9, { tags: ["web", "Python"] })], {
    'tags:"=python"': [9, 4, 7],
  });

describe("CategoryItems.lookup", () => {
  it("gives the Library spelling, the Book count and the first ids from one search", async () => {
    const server = python();
    const found = await createCategoryItems({ server }).lookup(LIB, { field: "tags", name: "python" }, { ids: 2 });
    expect(found).toEqual({ ok: true, value: { spelling: "Python", bookCount: 3, firstIds: [9, 4] } });
    expect(server.searches).toEqual([{ libraryId: LIB, query: 'tags:"=python"', offset: 0, limit: 2 }]);
  });

  it("searches with limit 1 and gives no ids when none are asked for", async () => {
    const server = python();
    const found = await createCategoryItems({ server }).lookup(LIB, { field: "tags", name: "python" });
    expect([found, server.searches.map((search) => search.limit)]).toEqual([
      { ok: true, value: { spelling: "Python", bookCount: 3, firstIds: [] } },
      [1],
    ]);
  });

  it("gives no spelling, no count and no ids, reading no Book, for an item no Book carries", async () => {
    const server = python();
    server.failSummariesWith(timeout);
    const found = await createCategoryItems({ server }).lookup(LIB, { field: "series", name: "Brand New" }, { ids: 5 });
    expect(found).toEqual({ ok: true, value: { spelling: undefined, bookCount: 0, firstIds: [] } });
  });

  it("gives no spelling when the Book the search found is gone", async () => {
    const server = shelf([], { 'tags:"=python"': [77] });
    const found = await createCategoryItems({ server }).lookup(LIB, { field: "tags", name: "python" });
    expect(found).toEqual({ ok: true, value: { spelling: undefined, bookCount: 1, firstIds: [] } });
  });

  const spelled: { field: CategoryField; over: Partial<Book>; asked: string; spelling: string }[] = [
    {
      field: "series",
      over: { series: { name: "Sherlock Holmes", index: 2 } },
      asked: "sherlock holmes",
      spelling: "Sherlock Holmes",
    },
    { field: "publisher", over: { publisher: "O'Reilly Media" }, asked: "o'reilly media", spelling: "O'Reilly Media" },
    {
      field: "authors",
      over: { authors: ["Ann Leckie", "Arthur Conan Doyle"] },
      asked: "arthur conan doyle",
      spelling: "Arthur Conan Doyle",
    },
    {
      field: "#shelf",
      over: { customFields: [{ key: "#shelf", name: "Shelf", datatype: "text", value: "Desk" }] },
      asked: "DESK",
      spelling: "Desk",
    },
    {
      field: "#genres",
      over: { customFields: [{ key: "#genres", name: "Genres", datatype: "text", value: ["SF", "Noir"] }] },
      asked: "noir",
      spelling: "Noir",
    },
  ];

  it.each(spelled)("spells $field as the Book the search finds holds it", async ({ field, over, asked, spelling }) => {
    const server = shelf([book(3, over)], { [`${field}:"=${asked}"`]: [3] });
    const found = await createCategoryItems({ server }).lookup(LIB, { field, name: asked });
    expect(found).toMatchObject({ ok: true, value: { spelling, bookCount: 1 } });
  });

  it("fails with the search's error", async () => {
    const server = python();
    server.failSearchWith(timeout);
    expect(await createCategoryItems({ server }).lookup(LIB, { field: "tags", name: "python" })).toEqual(err(timeout));
  });

  it("fails with the Book summaries read's error", async () => {
    const server = python();
    server.failSummariesWith(timeout);
    expect(await createCategoryItems({ server }).lookup(LIB, { field: "tags", name: "python" })).toEqual(err(timeout));
  });
});
