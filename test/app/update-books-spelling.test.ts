// Use-case seam (#284, ADR-0039): calibre_update_books writes every Category value of its change in
// the Library's spelling, so it never renames an item on Books outside its Selection: each tag of a
// `tags` replace, series, publisher, each author and each text or series custom column value. The
// Selection's Books spell a value first; one the Selection lacks costs one CategoryItems lookup. An
// enumeration column keeps the value as given: Calibre keeps its case. Over FakeContentServer.
import { describe, expect, it } from "vitest";
import { createCategoryItems } from "../../src/app/category-items.js";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import { updateBooks, type UpdateBooksRequest } from "../../src/app/update-books.js";
import type { Book, CustomField } from "../../src/domain/book/book.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { FakeSigner } from "../fakes/fake-signer.js";

const NOW = Date.parse("2026-12-01T12:00:00Z");
const url = "http://localhost:8080";
const LIB = "test-library";

const SHELF: CustomField = { key: "#shelf", name: "Shelf", datatype: "text", value: null };
const STATUS: CustomField = { key: "#status", name: "Status", datatype: "enumeration", value: null };

/** A FakeContentServer that counts its Book summaries reads. */
class CountingServer extends FakeContentServer {
  summaryReads = 0;

  override bookSummaries(libraryId: string, ids: readonly number[]) {
    this.summaryReads += 1;
    return super.bookSummaries(libraryId, ids);
  }
}

const book = (id: number, over: Partial<Book> = {}): Book =>
  aBook({
    id,
    title: `Title ${id}`,
    authors: [`Author ${id}`],
    lastModified: "2026-11-26T07:50:17+00:00",
    customFields: [{ ...SHELF }, { ...STATUS }],
    ...over,
  });

const column = (field: CustomField, value: CustomField["value"]): CustomField => ({ ...field, value });

function shelf(books: Book[], matches: Record<string, number[]> = {}): CountingServer {
  return new CountingServer({
    info: { libraries: [aLibrary({ id: LIB, name: LIB })], defaultLibraryId: LIB },
    books: { [LIB]: books },
    matches: { [LIB]: matches },
  });
}

const run = (server: FakeContentServer, request: UpdateBooksRequest) =>
  updateBooks(
    {
      server,
      writes: server,
      libraries: createLibraryResolver({ server }),
      items: createCategoryItems({ server }),
      signer: new FakeSigner(),
      clock: { now: () => NOW },
      settings: { serverUrl: url },
    },
    request,
  );

async function confirmed(server: FakeContentServer, request: UpdateBooksRequest) {
  const preview = await run(server, request);
  if (!preview.ok || preview.value.outcome !== "preview") throw new Error(`no Preview: ${JSON.stringify(preview)}`);
  return run(server, { ...request, confirmation: { token: preview.value.confirmation, accepted: true } });
}

const stored = async (server: FakeContentServer, id: number) => {
  const found = await server.book(LIB, id);
  return found.ok ? found.value : undefined;
};

/** Book 1 in the Selection has no tags; Book 9 outside it carries python. */
const outside = () => shelf([book(1), book(9, { tags: ["python", "web"] })], { 'tags:"=Python"': [9] });

describe("updateBooks: a tags replace in the Library's spelling", () => {
  it("writes python for a tags replace giving Python, and the Preview says so", async () => {
    const result = await run(outside(), { ids: [1], fields: { tags: ["Python"] } });
    expect(result).toMatchObject({
      ok: true,
      value: {
        books: [{ id: 1, tags: { before: [], after: ["python"] } }],
        librarySpellings: [{ field: "tags", asked: "Python", written: "python" }],
      },
    });
  });

  it("leaves the tag on Book 9 as it was once the change is applied", async () => {
    const server = outside();
    await confirmed(server, { ids: [1], fields: { tags: ["Python"] } });
    expect([server.writes.map((w) => w.changes), (await stored(server, 9))?.tags]).toEqual([
      [{ tags: ["python"] }],
      ["python", "web"],
    ]);
  });
});

/** Book 1 in the Selection has none of these Fields; Book 9 outside it carries each. */
const holmes = () =>
  shelf(
    [
      book(1),
      book(9, {
        series: { name: "Sherlock Holmes", index: 1 },
        publisher: "O'Reilly Media",
        authors: ["Arthur Conan Doyle"],
        customFields: [column(SHELF, "Desk"), { ...STATUS }],
      }),
    ],
    {
      'series:"=sherlock holmes"': [9],
      'publisher:"=o\'reilly media"': [9],
      'authors:"=arthur conan doyle"': [9],
      '#shelf:"=desk"': [9],
    },
  );

describe("updateBooks: other Category Fields in the Library's spelling", () => {
  it("writes series Sherlock Holmes for sherlock holmes, with its Preview spelling", async () => {
    const result = await run(holmes(), { ids: [1], fields: { series: "sherlock holmes" } });
    expect(result).toMatchObject({
      ok: true,
      value: {
        books: [{ id: 1, fields: [{ field: "series", after: "Sherlock Holmes" }] }],
        librarySpellings: [{ field: "series", asked: "sherlock holmes", written: "Sherlock Holmes" }],
      },
    });
  });

  it("writes publisher, one author of two and a text custom column in the Library's spelling", async () => {
    const server = holmes();
    const request: UpdateBooksRequest = {
      ids: [1],
      fields: {
        publisher: "o'reilly media",
        authors: ["Ann Leckie", "arthur conan doyle"],
        customFields: { "#shelf": "desk" },
      },
    };
    const preview = await run(server, request);
    await confirmed(server, request);
    expect([
      preview.ok && preview.value.outcome === "preview" && preview.value.librarySpellings,
      server.writes.map((w) => w.changes),
    ]).toEqual([
      [
        { field: "authors", asked: "arthur conan doyle", written: "Arthur Conan Doyle" },
        { field: "publisher", asked: "o'reilly media", written: "O'Reilly Media" },
        { field: "#shelf", asked: "desk", written: "Desk" },
      ],
      [{ authors: ["Ann Leckie", "Arthur Conan Doyle"], publisher: "O'Reilly Media", "#shelf": "Desk" }],
    ]);
  });

  it("looks the spelling up again when the change is applied", async () => {
    const server = holmes();
    await confirmed(server, { ids: [1], fields: { series: "sherlock holmes" } });
    expect(server.searches.map((search) => search.query)).toEqual([
      'series:"=sherlock holmes"',
      'series:"=sherlock holmes"',
    ]);
  });
});

describe("updateBooks: what a spelling costs", () => {
  it("writes a value the Library does not hold as given, after one search and no Book summaries read", async () => {
    const server = shelf([book(1)]);
    const result = await run(server, { ids: [1], fields: { series: "Brand New" } });
    expect([result.ok && result.value.outcome === "preview" && result.value, server.searches.length]).toEqual([
      expect.objectContaining({
        books: [expect.objectContaining({ fields: [expect.objectContaining({ after: "Brand New" })] })],
      }),
      1,
    ]);
    // the one summaries read is the Selection's
    expect(server.summaryReads).toBe(1);
  });

  it("gives no spelling line for a value written as given", async () => {
    const result = await run(shelf([book(1)]), { ids: [1], fields: { series: "Brand New" } });
    expect(result.ok && result.value.outcome === "preview" && result.value.librarySpellings).toBeUndefined();
  });

  it("makes no search for a value a Book of the Selection carries in another case", async () => {
    const server = shelf([book(1), book(2, { series: { name: "Dune", index: 1 }, tags: ["SF"] })]);
    const result = await run(server, { ids: [1, 2], fields: { series: "DUNE", tags: ["sf"] } });
    expect([result.ok && result.value.outcome === "preview" && result.value.books, server.searches]).toEqual([
      [
        expect.objectContaining({
          id: 1,
          tags: { before: [], after: ["SF"] },
          fields: [expect.objectContaining({ after: "Dune" })],
        }),
      ],
      [],
    ]);
  });

  it("writes an enumeration custom column value as given, with no search", async () => {
    const server = shelf([book(1), book(9, { customFields: [{ ...SHELF }, column(STATUS, "Done")] })], {
      '#status:"=done"': [9],
    });
    await confirmed(server, { ids: [1], fields: { customFields: { "#status": "done" } } });
    expect([server.searches, server.writes.map((w) => w.changes)]).toEqual([[], [{ "#status": "done" }]]);
  });
});

describe("updateBooks: a series custom column in the Library's spelling", () => {
  const SAGA: CustomField = { key: "#saga", name: "Saga", datatype: "series", value: null };

  it("writes a series column value as the Library spells it, after one lookup", async () => {
    const server = shelf(
      [book(1, { customFields: [{ ...SAGA }] }), book(9, { customFields: [column(SAGA, "Dune Chronicles")] })],
      { '#saga:"=dune chronicles"': [9] },
    );
    await confirmed(server, { ids: [1], fields: { customFields: { "#saga": "dune chronicles" } } });
    expect(server.writes.map((w) => w.changes)).toEqual([{ "#saga": "Dune Chronicles" }]);
  });
});
