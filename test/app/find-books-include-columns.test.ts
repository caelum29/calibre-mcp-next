// Use-case seam (#679): a custom column in the `include` of calibre_find_books: how it is checked
// against the Library's columns, what its Cursor carries, and which Content Server requests it costs.
import { describe, expect, it, vi } from "vitest";
import { findBooks, type FindBooksRequest } from "../../src/app/find-books.js";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import type { CustomColumn } from "../../src/domain/library/custom-column.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";

const myBooks = aLibrary({ id: "My_Books", name: "My Books" });

const COLUMNS: CustomColumn[] = [
  { key: "#shelf", name: "Shelf", datatype: "text" },
  { key: "#read", name: "Read on", datatype: "datetime" },
  { key: "#summary", name: "Summary", datatype: "comments" },
];

/** The use-case's ports over one fake Content Server, and the requests made through them. */
function over() {
  const server = new FakeContentServer({
    info: { libraries: [myBooks], defaultLibraryId: myBooks.id },
    books: { [myBooks.id]: ["Alpha", "Beta", "Delta", "Gamma"].map((title) => aBook({ title })) },
    customColumns: { [myBooks.id]: COLUMNS },
  });
  const libraries = createLibraryResolver({ server });
  const columns = vi.spyOn(server, "customColumns");
  const searches = vi.spyOn(server, "search");
  const summaries = vi.spyOn(server, "bookSummaries");
  const terms = vi.spyOn(server, "searchTerms");
  const requests = () => ({
    customColumns: columns.mock.calls,
    search: searches.mock.calls,
    bookSummaries: summaries.mock.calls.map(([libraryId, ids]) => [libraryId, ids.length]),
    searchTerms: terms.mock.calls.length,
  });
  return { ports: { server, libraries }, requests, columns };
}

const find = (request: Partial<FindBooksRequest>) => findBooks(over().ports, { limit: 20, ...request });

describe("findBooks: a custom column in include", () => {
  it.each([
    ["#shelf", "#shelf"],
    [" #Shelf ", "#shelf"],
    ["rating,#READ,#shelf", "rating,#read,#shelf"],
    ["#shelf,title,#SHELF", "#shelf"],
  ])("reads %j as %s", async (written, parsed) => {
    expect(await find({ include: written })).toMatchObject({ ok: true, value: { include: parsed } });
  });

  it("refuses a long-text column, before the search", async () => {
    const { ports, requests } = over();
    const found = await findBooks(ports, { include: "rating,#Summary", limit: 20 });
    expect(found).toEqual({
      ok: false,
      error: {
        code: "invalid_input",
        reason: "long_text_column",
        include: "rating,#Summary",
        name: "#summary",
        libraryId: "My_Books",
      },
    });
    expect(requests()).toMatchObject({ search: [], bookSummaries: [] });
  });

  it("refuses a #name the Library has no column for, with the columns include takes, before the search", async () => {
    const { ports, requests } = over();
    const found = await findBooks(ports, { include: "#shelf,#nope", limit: 20 });
    expect(found).toEqual({
      ok: false,
      error: {
        code: "invalid_input",
        reason: "unknown_column",
        include: "#shelf,#nope",
        name: "#nope",
        columns: ["#shelf", "#read"],
        libraryId: "My_Books",
      },
    });
    expect(requests()).toMatchObject({ search: [], bookSummaries: [] });
  });

  it.each([
    ["a fourth Field", "#shelf,#read,rating,tags"],
    ["a standard name include does not take", "#shelf,stars"],
    ["a # with no name", "#"],
  ])("refuses %s as invalid_input, before any request", async (_title, include) => {
    const { ports, requests } = over();
    const found = await findBooks(ports, { include, limit: 20 });
    expect(found).toMatchObject({ ok: false, error: { code: "invalid_input", include } });
    expect(requests()).toEqual({ customColumns: [], search: [], bookSummaries: [], searchTerms: 0 });
  });

  it("gives the Content Server's failure to list the columns", async () => {
    const { ports, columns } = over();
    columns.mockResolvedValue({
      ok: false,
      error: { code: "server_error", retryable: true, url: "http://localhost:8080", status: 500 },
    });
    const found = await findBooks(ports, { include: "#shelf", limit: 20 });
    expect(found).toMatchObject({ ok: false, error: { code: "server_error", libraryId: "My_Books" } });
  });
});

describe("findBooks: the requests a custom column in include costs", () => {
  it.each([
    ["no include", {}],
    ["standard Fields", { include: "series,rating,tags" }],
    ["a sort by a custom column", { sort: "#shelf" }],
    ["limit 0 with a custom column", { include: "#shelf", limit: 0 }],
  ])("asks for no columns with %s", async (_title, request) => {
    const { ports, requests } = over();
    const found = await findBooks(ports, { limit: 20, ...request });
    expect(found.ok).toBe(true);
    expect(requests().customColumns).toEqual([]);
  });

  it("adds one read of the Library's columns, and nothing else, for a #name", async () => {
    const without = over();
    const withColumns = over();
    await findBooks(without.ports, { limit: 20 });
    await findBooks(withColumns.ports, { limit: 20, include: "#shelf,#read" });
    expect(withColumns.requests()).toEqual({ ...without.requests(), customColumns: [["My_Books"]] });
  });
});

/** The Cursor after a first page of two Books. */
async function cursorOf(include: string): Promise<string> {
  const found = await find({ include, limit: 2 });
  if (!found.ok || found.value.nextCursor === null) throw new Error(JSON.stringify(found));
  return found.value.nextCursor;
}

describe("findBooks: a custom column in include and the Cursor", () => {
  it.each([
    ["omitting include", {}],
    ["repeating include in another case", { include: "#SHELF, rating" }],
  ])("shows the column on page 2, %s, without reading the columns again", async (_title, request) => {
    const cursor = await cursorOf("#shelf,rating");
    const { ports, requests } = over();
    const found = await findBooks(ports, { cursor, limit: 2, ...request });
    expect(found).toMatchObject({ ok: true, value: { offset: 2, include: "#shelf,rating" } });
    expect(requests().customColumns).toEqual([]);
  });

  it.each(["#read,rating", "#nope"])(
    "refuses the Cursor repeated with include %j as another search",
    async (include) => {
      const cursor = await cursorOf("#shelf,rating");
      const { ports, requests } = over();
      const found = await findBooks(ports, { cursor, include, limit: 2 });
      expect(found).toMatchObject({ ok: false, error: { code: "invalid_cursor", reason: "other_search" } });
      expect(requests().customColumns).toEqual([]);
    },
  );
});
