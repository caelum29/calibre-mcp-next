// Seam (#476): the Book-ref resolver over FakeContentServer turns a list of Books, each named by its
// book id or its uuid, into numeric book ids, with one search for all the uuids of the list.
import { describe, expect, it } from "vitest";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import { ok } from "../../src/domain/kernel/result.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";

const myBooks = aLibrary({ id: "My_Books", name: "My Books" });
const DUNE = "0d6f0a3e-8a0e-4c1b-9a37-1f2e3d4c5b6a";
const EMMA = "c2a7e9d4-51b3-4f60-8e12-7b9a0c3d5e81";
const NO_BOOK = "11111111-2222-4333-8444-555555555555";

/** Dune is Book 42 and Emma Book 7; `matches` is what each uuid search finds. */
function resolver(matches: Record<string, number[]> = {}) {
  const server = new FakeContentServer({
    info: { libraries: [myBooks], defaultLibraryId: myBooks.id },
    books: {
      [myBooks.id]: [aBook({ id: 42, uuid: DUNE, title: "Dune" }), aBook({ id: 7, uuid: EMMA, title: "Emma" })],
    },
    matches: { [myBooks.id]: matches },
  });
  return { server, books: createLibraryResolver({ server }), queries: () => server.searches.map((s) => s.query) };
}

describe("the Book-ref resolver of a list", () => {
  it("takes ids, numeric strings too, as they are with no request", async () => {
    const { server, books } = resolver();
    server.failWith({ code: "timeout", retryable: true, url: "http://localhost:8080", attempts: 3 });
    expect(await books.bookIds(myBooks.id, [42, "7", 42])).toEqual({ ok: true, value: [42, 7, 42] });
    expect(server.searches).toEqual([]);
  });

  it("finds every uuid with one search and keeps the order of the list, not the search's", async () => {
    const { books, queries } = resolver({ [`uuid:"=${EMMA}" or uuid:"=${DUNE}"`]: [42, 7] });
    expect(await books.bookIds(myBooks.id, [EMMA, `uuid:${DUNE}`])).toEqual({ ok: true, value: [7, 42] });
    expect(queries()).toEqual([`uuid:"=${EMMA}" or uuid:"=${DUNE}"`]);
  });

  it("gives a Book named by its id, its uuid and uuid: in capitals the same id each time", async () => {
    const { books, queries } = resolver({ [`uuid:"=${DUNE}"`]: [42] });
    const refs = [42, DUNE, 7, `UUID:${DUNE.toUpperCase()}`];
    expect(await books.bookIds(myBooks.id, refs)).toEqual({ ok: true, value: [42, 42, 7, 42] });
    expect(queries()).toEqual([`uuid:"=${DUNE}"`]);
  });

  it("leaves a uuid with no Book, and a string that is no uuid, as given", async () => {
    const { books } = resolver({ [`uuid:"=${DUNE}" or uuid:"=${NO_BOOK}"`]: [42] });
    const refs = [DUNE, `uuid:${NO_BOOK}`, 999, "Fluent Python"];
    expect(await books.bookIds(myBooks.id, refs)).toEqual({
      ok: true,
      value: [42, `uuid:${NO_BOOK}`, 999, "Fluent Python"],
    });
  });

  it("leaves the only uuid as given when no Book has it", async () => {
    const { books } = resolver({ [`uuid:"=${NO_BOOK}"`]: [] });
    expect(await books.bookIds(myBooks.id, [NO_BOOK])).toEqual({ ok: true, value: [NO_BOOK] });
  });

  it("asks for no more than 100 uuids in one search, the most that fits Calibre's request line", async () => {
    const uuids = Array.from({ length: 101 }, (_, i) => `22222222-2222-4333-8444-${String(i).padStart(12, "0")}`);
    const { server, books } = resolver();
    await books.bookIds(myBooks.id, uuids);
    expect(server.searches.map((s) => s.query.split(" or ").length)).toEqual([100, 1]);
  });

  it("passes a failure of the search, and of the read that tells its Books apart, through", async () => {
    const timeout = { code: "timeout", retryable: true, url: "http://localhost:8080", attempts: 3 } as const;
    const search = resolver();
    search.server.failSearchWith(timeout);
    expect(await search.books.bookIds(myBooks.id, [DUNE])).toEqual({ ok: false, error: timeout });
    const read = resolver({ [`uuid:"=${DUNE}" or uuid:"=${EMMA}"`]: [42, 7] });
    read.server.failSummariesWith(timeout);
    expect(await read.books.bookIds(myBooks.id, [DUNE, EMMA])).toEqual({ ok: false, error: timeout });
  });

  it("leaves a uuid as given when Calibre's answer does not say which Book has it", async () => {
    const { server } = resolver();
    const without = {
      libraryInfo: () => server.libraryInfo(),
      search: () => Promise.resolve(ok({ total: 1, bookIds: [42] })),
      bookSummaries: async (libraryId: string, ids: readonly number[]) => {
        const read = await server.bookSummaries(libraryId, ids);
        return read.ok ? ok(read.value.map(({ uuid: _uuid, ...book }) => book)) : read;
      },
    };
    const books = createLibraryResolver({ server: without });
    expect(await books.bookIds(myBooks.id, [DUNE])).toEqual({ ok: true, value: [DUNE] });
  });
});
