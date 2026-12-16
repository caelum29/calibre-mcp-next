// Use-case seam (#677): the `include` of calibre_find_books: how it is parsed, what its Cursor
// carries, and that it costs no Content Server request.
import { describe, expect, it, vi } from "vitest";
import { findBooks, type FindBooksRequest } from "../../src/app/find-books.js";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";

const myBooks = aLibrary({ id: "My_Books", name: "My Books" });

function shelf(): FakeContentServer {
  return new FakeContentServer({
    info: { libraries: [myBooks], defaultLibraryId: myBooks.id },
    books: {
      [myBooks.id]: ["Alpha", "Beta", "Delta", "Gamma"].map((title) => aBook({ title, rating: 4, tags: ["python"] })),
    },
  });
}

/** The use-case's ports over one fake Content Server, and every request made through them, the Library's resolution included. */
function over() {
  const server = shelf();
  const libraries = createLibraryResolver({ server });
  const resolves = vi.spyOn(libraries, "resolve");
  const searches = vi.spyOn(server, "search");
  const summaries = vi.spyOn(server, "bookSummaries");
  const terms = vi.spyOn(server, "searchTerms");
  const requests = () => ({
    resolve: resolves.mock.calls.length,
    search: searches.mock.calls,
    bookSummaries: summaries.mock.calls.map(([libraryId, ids]) => [libraryId, ids.length]),
    searchTerms: terms.mock.calls.length,
  });
  return { ports: { server, libraries }, requests };
}

const find = (request: Partial<FindBooksRequest>) => findBooks(over().ports, { limit: 20, ...request });

async function includeOf(request: Partial<FindBooksRequest>): Promise<string | undefined> {
  const found = await find(request);
  if (!found.ok) throw new Error(JSON.stringify(found.error));
  return found.value.include;
}

/** The Cursor after a first page of two Books. */
async function cursorOf(request: Partial<FindBooksRequest>): Promise<string> {
  const found = await find({ limit: 2, ...request });
  if (!found.ok || found.value.nextCursor === null) throw new Error(JSON.stringify(found));
  return found.value.nextCursor;
}

describe("findBooks: include", () => {
  it.each([
    ["rating", "rating"],
    ["tags,rating", "tags,rating"],
    [" Rating ,  TAGS ", "rating,tags"],
    ["rating,tags,RATING", "rating,tags"],
    ["title,series,Authors", "series"],
    ["series,rating,pubdate", "series,rating,pubdate"],
    ["rating,rating,tags,series", "rating,tags,series"],
    ["title,rating,tags,series,authors", "rating,tags,series"],
    ["timestamp,last_modified,publisher", "timestamp,last_modified,publisher"],
    ["languages", "languages"],
  ])("reads %j as %s", async (written, parsed) => {
    expect(await includeOf({ include: written })).toBe(parsed);
  });

  it.each(["title", "authors", "Title, authors"])("names no Field for %j", async (written) => {
    const found = await find({ include: written });
    expect(found.ok && "include" in found.value).toBe(false);
  });

  it("names no Field when the call gives no include", async () => {
    const found = await find({});
    expect(found.ok && "include" in found.value).toBe(false);
  });

  it.each([
    ["a fourth Field", "series,rating,pubdate,tags"],
    ["an empty name", "rating,,tags"],
    ["an empty include", ""],
    ["identifiers", "identifiers"],
    ["formats", "rating,formats"],
    ["size", "Size"],
    ["cover", "cover"],
    ["a custom column", "#shelf"],
    ["comments", "comments"],
    ["a name Calibre lacks", "stars"],
  ])("refuses %s as invalid_input, before any request", async (_title, include) => {
    const { ports, requests } = over();
    const found = await findBooks(ports, { include, limit: 20 });
    expect(found).toMatchObject({ ok: false, error: { code: "invalid_input", include } });
    expect(requests()).toEqual({ resolve: 0, search: [], bookSummaries: [], searchTerms: 0 });
  });

  it("makes the same Content Server requests with include as without", async () => {
    const without = over();
    const withFields = over();
    await findBooks(without.ports, { limit: 20 });
    await findBooks(withFields.ports, { limit: 20, include: "series,rating,tags" });
    expect(without.requests().bookSummaries).toEqual([["My_Books", 4]]);
    expect(withFields.requests()).toEqual(without.requests());
  });

  it("keeps both the Sort and the include for a Field named in both", async () => {
    const found = await find({ sort: "-rating", include: "tags,rating" });
    expect(found).toMatchObject({ ok: true, value: { sort: "-rating", include: "tags,rating" } });
  });

  it.each(["rating", "stars", "rating,,tags", "series,rating,pubdate,tags"])(
    "ignores include %j for limit 0",
    async (include) => {
      const found = await find({ include, limit: 0 });
      expect(found).toMatchObject({ ok: true, value: { total: 4, books: [] } });
      expect(found.ok && "include" in found.value).toBe(false);
    },
  );
});

describe("findBooks: include and the Cursor", () => {
  const refused = { ok: false, error: { code: "invalid_cursor", reason: "other_search" } };

  it("takes the Cursor's include when the call omits it", async () => {
    const cursor = await cursorOf({ include: "tags,rating" });
    expect(await find({ cursor, limit: 2 })).toMatchObject({
      ok: true,
      value: { offset: 2, include: "tags,rating" },
    });
  });

  it("continues with the same names in another case and spacing", async () => {
    const cursor = await cursorOf({ include: "tags,rating" });
    expect(await find({ cursor, include: " Tags , RATING,tags,title", limit: 2 })).toMatchObject({
      ok: true,
      value: { offset: 2, include: "tags,rating" },
    });
  });

  it("carries the include on to the Cursor of the next page", async () => {
    const first = await cursorOf({ include: "series", limit: 1 });
    const second = await cursorOf({ cursor: first, limit: 1 });
    expect(await find({ cursor: second, limit: 1 })).toMatchObject({
      ok: true,
      value: { offset: 2, include: "series" },
    });
  });

  it.each(["series", "rating,tags", "tags", "tags,rating,series", "title"])(
    "refuses a Cursor of include tags,rating repeated with include %j",
    async (include) => {
      const cursor = await cursorOf({ include: "tags,rating" });
      expect(await find({ cursor, include, limit: 2 })).toMatchObject(refused);
    },
  );

  it("refuses a Cursor of a search without include repeated with one", async () => {
    const cursor = await cursorOf({});
    expect(await find({ cursor, include: "rating", limit: 2 })).toMatchObject(refused);
  });

  it("continues a Cursor of a search without include, repeated with title alone", async () => {
    const cursor = await cursorOf({});
    expect(await find({ cursor, include: "title", limit: 2 })).toMatchObject({ ok: true, value: { offset: 2 } });
  });

  it("shows no Fields for a count, even from a Cursor that carries some", async () => {
    const cursor = await cursorOf({ include: "rating" });
    const found = await find({ cursor, limit: 0 });
    expect(found).toMatchObject({ ok: true, value: { total: 4, books: [] } });
    expect(found.ok && "include" in found.value).toBe(false);
  });

  it("refuses a malformed include beside a Cursor as invalid_input", async () => {
    const cursor = await cursorOf({ include: "rating" });
    expect(await find({ cursor, include: "stars", limit: 2 })).toMatchObject({
      ok: false,
      error: { code: "invalid_input" },
    });
  });

  // The token as the server issued it before #677, written out: it has no member for include.
  const old = Buffer.from(JSON.stringify({ l: "My_Books", q: "", o: 2, s: "title", k: "calibre_find_books" })).toString(
    "base64url",
  );

  it("continues a Cursor issued before include existed, without Fields", async () => {
    const found = await find({ cursor: old, limit: 2 });
    expect(found).toMatchObject({ ok: true, value: { offset: 2, total: 4 } });
    expect(found.ok && "include" in found.value).toBe(false);
  });

  it.each([7, "", "stars", "Rating", "rating,rating", "title"])(
    "refuses a token whose include is %j, which this server never issues, as unreadable",
    async (i) => {
      const forged = Buffer.from(
        JSON.stringify({ l: "My_Books", q: "", o: 2, s: "title", i, k: "calibre_find_books" }),
      ).toString("base64url");
      expect(await find({ cursor: forged, limit: 2 })).toEqual({
        ok: false,
        error: { code: "invalid_cursor", reason: "unreadable" },
      });
    },
  );
});
