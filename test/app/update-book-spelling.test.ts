// Use-case seam (#318, ADR-0039): calibre_update_book writes each Category value in the Library's
// spelling, so a call on one Book renames no item on the others: each tag, author, series, publisher
// and text custom column value. The Book's own values spell first; any other value costs one
// CategoryItems lookup. Over FakeContentServer with the real createCategoryItems.
import { describe, expect, it } from "vitest";
import { createCategoryItems } from "../../src/app/category-items.js";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import { updateBook, type UpdateBookRequest } from "../../src/app/update-book.js";
import type { Book, CustomField } from "../../src/domain/book/book.js";
import type { ContentServerError } from "../../src/domain/content-server/content-server-error.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";

const LIB = "test-library";
const url = "http://localhost:8080";

const SHELF: CustomField = { key: "#shelf", name: "Shelf", datatype: "text", value: null };
const STATUS: CustomField = { key: "#status", name: "Status", datatype: "enumeration", value: null };

const column = (field: CustomField, value: CustomField["value"]): CustomField => ({ ...field, value });

/** Book 9 carries an item of each Category Field; a search finds it by each name in lower case. */
const book9 = aBook({
  id: 9,
  title: "Nine",
  tags: ["Python"],
  authors: ["J. R. R. Tolkien"],
  series: { name: "Sherlock Holmes", index: 1 },
  publisher: "O'Reilly Media",
  customFields: [column(SHELF, "Desk"), column(STATUS, "Done")],
});

const MATCHES = {
  'tags:"=python"': [9],
  'tags:"=Python"': [9],
  'authors:"=j. r. r. tolkien"': [9],
  'series:"=sherlock holmes"': [9],
  'publisher:"=o\'reilly media"': [9],
  '#shelf:"=desk"': [9],
  '#status:"=done"': [9],
};

/** Book 7, the one a call changes, next to Book 9. */
function library(over: Partial<Book> = {}): FakeContentServer {
  const book7 = aBook({
    id: 7,
    title: "Seven",
    authors: ["Ann Leckie"],
    tags: ["Fiction"],
    customFields: [{ ...SHELF }, { ...STATUS }],
    ...over,
  });
  return new FakeContentServer({
    info: { libraries: [aLibrary({ id: LIB, name: LIB })], defaultLibraryId: LIB },
    books: { [LIB]: [book7, book9] },
    matches: { [LIB]: MATCHES },
  });
}

const update = (server: FakeContentServer, fields: UpdateBookRequest["fields"]) =>
  updateBook(
    { server, writes: server, libraries: createLibraryResolver({ server }), items: createCategoryItems({ server }) },
    { id: 7, library: LIB, fields },
  );

const written = (server: FakeContentServer) => server.writes.map((w) => w.changes);
const searched = (server: FakeContentServer) => server.searches.map((s) => s.query);

describe("updateBook: a value another Book carries in another case", () => {
  it("writes the tag Python for python after one search, and reports the spelling", async () => {
    const server = library();
    const result = await update(server, { tags: ["python"] });
    expect([written(server), searched(server)]).toEqual([[{ tags: ["Python"] }], ['tags:"=python"']]);
    expect(result).toMatchObject({
      ok: true,
      value: {
        changed: [{ field: "tags", before: ["Fiction"], after: ["Python"] }],
        librarySpellings: [{ field: "tags", asked: "python", written: "Python" }],
      },
    });
  });

  it.each<{ value: string; fields: UpdateBookRequest["fields"]; changes: object; spelling: object }>([
    {
      value: "authors",
      fields: { authors: ["Ann Leckie", "j. r. r. tolkien"] },
      changes: { authors: ["Ann Leckie", "J. R. R. Tolkien"] },
      spelling: { field: "authors", asked: "j. r. r. tolkien", written: "J. R. R. Tolkien" },
    },
    {
      value: "series",
      fields: { series: "sherlock holmes" },
      changes: { series: "Sherlock Holmes" },
      spelling: { field: "series", asked: "sherlock holmes", written: "Sherlock Holmes" },
    },
    {
      value: "publisher",
      fields: { publisher: "o'reilly media" },
      changes: { publisher: "O'Reilly Media" },
      spelling: { field: "publisher", asked: "o'reilly media", written: "O'Reilly Media" },
    },
    {
      value: "a text custom column",
      fields: { customFields: { "#shelf": "desk" } },
      changes: { "#shelf": "Desk" },
      spelling: { field: "#shelf", asked: "desk", written: "Desk" },
    },
  ])("writes $value in the Library's spelling after one search", async ({ fields, changes, spelling }) => {
    const server = library();
    const result = await update(server, fields);
    expect([written(server), server.searches.length, result.ok && result.value.librarySpellings]).toEqual([
      [changes],
      1,
      [spelling],
    ]);
  });

  it("looks up a value named twice once", async () => {
    const server = library();
    await update(server, { authors: ["j. r. r. tolkien", "j. r. r. tolkien"], tags: ["python", "python"] });
    expect(searched(server)).toEqual(['tags:"=python"', 'authors:"=j. r. r. tolkien"']);
  });

  it("confirms a write whose answer was lost when the re-read shows the spelled values", async () => {
    const server = library();
    const dropped: ContentServerError = { code: "write_unconfirmed", retryable: false, url };
    server.failNext("setFields", dropped, { afterApplying: true });
    const result = await update(server, { series: "sherlock holmes" });
    expect(result).toMatchObject({
      ok: true,
      value: {
        changed: [{ field: "series", before: null, after: "Sherlock Holmes" }],
        confirmedByReRead: true,
        librarySpellings: [{ field: "series", asked: "sherlock holmes", written: "Sherlock Holmes" }],
      },
    });
  });
});

describe("updateBook: a value that costs no search or gets no spelling", () => {
  it("takes the Book's own spelling first, with no search, though no Field changes", async () => {
    const server = library({ tags: ["PYTHON"] });
    const result = await update(server, { tags: ["python"] });
    expect([written(server), searched(server)]).toEqual([[{ tags: ["PYTHON"] }], []]);
    expect(result).toMatchObject({
      ok: true,
      value: { changed: [], librarySpellings: [{ field: "tags", asked: "python", written: "PYTHON" }] },
    });
  });

  it("writes a value the Library does not hold as given, after one search", async () => {
    const server = library();
    const result = await update(server, { series: "Brand New" });
    expect([written(server), server.searches.length, result.ok && result.value.librarySpellings]).toEqual([
      [{ series: "Brand New" }],
      1,
      undefined,
    ]);
  });

  it("reports no spelling for a value asked as the Library spells it", async () => {
    const server = library();
    const result = await update(server, { tags: ["Python"] });
    expect([written(server), result.ok && result.value.librarySpellings]).toEqual([[{ tags: ["Python"] }], undefined]);
  });

  it("writes an enumeration column value as given, with no search", async () => {
    const server = library();
    await update(server, { customFields: { "#status": "done" } });
    expect([written(server), searched(server)]).toEqual([[{ "#status": "done" }], []]);
  });

  it("clears series with an empty value and no search", async () => {
    const server = library({ series: { name: "Dune", index: 1 } });
    await update(server, { series: "" });
    expect([written(server), searched(server)]).toEqual([[{ series: "" }], []]);
  });

  it("leaves title, languages, identifiers, rating and pubdate as given, with no search", async () => {
    const server = library();
    await update(server, {
      title: "python",
      languages: ["ukr"],
      identifiers: { url: "U" },
      rating: 4,
      pubdate: "2020",
    });
    expect([written(server), searched(server)]).toEqual([
      [{ title: "python", languages: ["ukr"], identifiers: { url: "U" }, rating: 4, pubdate: "2020-01-01" }],
      [],
    ]);
  });
});

describe("updateBook: a call that fails before the write", () => {
  it("refuses an unknown custom column before any search", async () => {
    const server = library();
    const result = await update(server, { tags: ["python"], customFields: { "#genre": "x" } });
    expect(result).toMatchObject({ ok: false, error: { code: "invalid_input", reason: "unknown_custom_field" } });
    expect([written(server), searched(server)]).toEqual([[], []]);
  });

  it("refuses a call that sets no Field, with no search", async () => {
    const server = library();
    const result = await update(server, {});
    expect(result).toMatchObject({ ok: false, error: { code: "invalid_input", reason: "no_fields" } });
    expect([written(server), searched(server)]).toEqual([[], []]);
  });

  it("returns the first failed lookup's error in its Library, and sends no write", async () => {
    const server = library();
    const timeout: ContentServerError = { code: "timeout", retryable: true, url, attempts: 3 };
    server.failSearchWith(timeout);
    const result = await update(server, { tags: ["python"], series: "sherlock holmes" });
    expect(result).toEqual({ ok: false, error: { ...timeout, libraryId: LIB } });
    expect([written(server), searched(server)]).toEqual([[], ['tags:"=python"']]);
  });
});
