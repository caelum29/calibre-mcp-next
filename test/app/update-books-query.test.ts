// Use-case seam (#244): calibre_update_books over a search Selection, over FakeContentServer (named
// search results), a fake Signer and a fixed clock. The Preview shows the query, the count and the
// first 20 changing Books; its Confirmation binds the query, the count and a digest of the Books, so
// a Book that starts to match, leaves or changes before the Confirmation means nothing is written
// (ADR-0035). Ticket examples 1 to 3.
import { describe, expect, it } from "vitest";
import { createCategoryItems } from "../../src/app/category-items.js";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import { updateBooks, type UpdateBooksRequest } from "../../src/app/update-books.js";
import type { Book } from "../../src/domain/book/book.js";
import type { PageRequest } from "../../src/domain/book/search.js";
import type { ContentServerError } from "../../src/domain/content-server/content-server-error.js";
import { err } from "../../src/domain/kernel/result.js";
import { CONFIRMATION_TTL_MS } from "../../src/domain/write/confirmation.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { FakeSigner } from "../fakes/fake-signer.js";

const NOW = Date.parse("2026-11-30T12:00:00Z");
const PREVIEWED = "2026-11-26T07:50:17+00:00";
const EDITED = "2026-11-30T11:59:00+00:00";
const url = "http://localhost:8080";
const LIB = "test-library";
const QUERY = 'tags:"=python" and not identifiers:isbn:true';

const link = (id: number) => `${url}/#book_id=${id}&library_id=${LIB}&panel=book_details`;
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

const book = (id: number, tags: string[] = ["Python"], lastModified = PREVIEWED): Book =>
  aBook({ id, title: `Title ${id}`, authors: [`Author ${id}`], tags, lastModified });

/** A Library whose `QUERY` finds `matched`, in Calibre's order (by title, not by id). */
function library(books: Book[], matched: number[] = books.map((b) => b.id)): FakeContentServer {
  return new FakeContentServer({
    info: { libraries: [aLibrary({ id: LIB, name: LIB })], defaultLibraryId: LIB },
    books: { [LIB]: books },
    matches: { [LIB]: { [QUERY]: matched } },
  });
}

function portsOver(server: FakeContentServer, now = NOW) {
  return {
    server,
    writes: server,
    libraries: createLibraryResolver({ server }),
    items: createCategoryItems({ server }),
    signer: new FakeSigner(),
    clock: { now: () => now },
    settings: { serverUrl: url },
  };
}

const run = (server: FakeContentServer, request: UpdateBooksRequest, now = NOW) =>
  updateBooks(portsOver(server, now), request);

const toCheck: UpdateBooksRequest = { query: QUERY, addTags: ["to-check"] };

async function previewToken(server: FakeContentServer, request: UpdateBooksRequest = toCheck): Promise<string> {
  const preview = await run(server, request);
  if (!preview.ok || preview.value.outcome !== "preview") throw new Error(`no Preview: ${JSON.stringify(preview)}`);
  return preview.value.confirmation;
}

const accepted = (token: string) => ({ token, accepted: true });

describe("updateBooks over a query: the Preview", () => {
  it("says 37 Books, shows the first 20 in id order and 17 more, and counts none unchanged (example 1)", async () => {
    const server = library(
      range(1, 37).map((id) => book(id)),
      range(1, 37).toReversed(),
    );
    const result = await run(server, toCheck);
    expect(result).toEqual({
      ok: true,
      value: {
        outcome: "preview",
        libraryId: LIB,
        query: QUERY,
        found: 37,
        books: range(1, 20).map((id) => ({
          id,
          title: `Title ${id}`,
          authors: [`Author ${id}`],
          link: link(id),
          tags: { before: ["Python"], after: ["Python", "to-check"] },
        })),
        unlistedCount: 17,
        unchangedCount: 0,
        confirmation: expect.any(String) as unknown,
        expiresAt: new Date(NOW + CONFIRMATION_TTL_MS).toISOString(),
      },
    });
    expect(server.writes).toEqual([]);
  });

  it("counts the Books the change leaves as they are", async () => {
    const server = library([book(1), book(2, ["Python", "to-check"]), book(3), book(4, ["To-Check"])]);
    expect(await run(server, toCheck)).toMatchObject({
      ok: true,
      value: { found: 4, books: [{ id: 1 }, { id: 3 }], unlistedCount: 0, unchangedCount: 2 },
    });
  });

  it("runs the query given, trimmed, in the Library", async () => {
    const server = library([book(1)]);
    await run(server, { ...toCheck, query: ` ${QUERY} ` });
    expect(server.searches[0]).toMatchObject({ libraryId: LIB, query: QUERY, offset: 0 });
  });

  it("takes exactly 500 Books", async () => {
    const server = library(range(1, 500).map((id) => book(id)));
    expect(await run(server, toCheck)).toMatchObject({
      ok: true,
      value: { outcome: "preview", found: 500, unlistedCount: 480 },
    });
  });

  it("refuses a query matching 501 Books with invalid_input naming the cap, and writes nothing (example 3)", async () => {
    const server = library(range(1, 501).map((id) => book(id)));
    expect(await run(server, toCheck)).toEqual(
      err({ code: "invalid_input", reason: "too_many_matches", count: 501, max: 500, libraryId: LIB }),
    );
    expect(server.writes).toEqual([]);
  });

  it("is book_not_found, naming the query and the Library, when the query finds no Book", async () => {
    expect(await run(library([book(1)], []), toCheck)).toEqual(
      err({ code: "book_not_found", query: QUERY, libraryId: LIB }),
    );
  });

  it("passes on invalid_query when Calibre cannot parse the query", async () => {
    const server = library([book(1)]);
    const refused: ContentServerError = { code: "invalid_query", retryable: false, url, query: "(", reason: "bad" };
    server.failSearchWith(refused);
    expect(await run(server, { ...toCheck, query: "(" })).toEqual(err({ ...refused, libraryId: LIB }));
  });

  it("reads every page of a search Calibre answers 100 ids at a time", async () => {
    const server = new HundredAPage(library(range(1, 250).map((id) => book(id))));
    expect(await run(server, toCheck)).toMatchObject({ ok: true, value: { found: 250, unlistedCount: 230 } });
  });

  it("asks no Confirmation when the query's Books already are as the change would leave them", async () => {
    const server = library([book(2, ["to-check"]), book(1, ["To-Check"])]);
    expect(await run(server, toCheck)).toEqual({
      ok: true,
      value: { outcome: "nothing_to_change", libraryId: LIB, query: QUERY, unchanged: [1, 2], notFound: [] },
    });
  });
});

describe("updateBooks over a query: the Confirmation", () => {
  it("writes each changed Book once, in id order, and names the query in the result", async () => {
    const server = library([book(3), book(1), book(2, ["to-check"])]);
    const token = await previewToken(server);
    const result = await run(server, { ...toCheck, confirmation: accepted(token) });
    expect(result).toMatchObject({
      ok: true,
      value: {
        outcome: "updated",
        libraryId: LIB,
        query: QUERY,
        books: [
          { id: 1, outcome: "applied" },
          { id: 2, outcome: "unchanged" },
          { id: 3, outcome: "applied" },
        ],
        notFound: [],
        retryIds: [],
      },
    });
    expect(server.writes.map((w) => [w.bookId, w.changes])).toEqual([
      [1, { tags: ["Python", "to-check"] }],
      [3, { tags: ["Python", "to-check"] }],
    ]);
  });

  it("writes nothing when Book 4 starts to match before the Confirmation (example 2)", async () => {
    const token = await previewToken(library([book(1), book(2), book(3), book(4)], [1, 2, 3]));
    const later = library([book(1), book(2), book(3), book(4)], [1, 2, 3, 4]);
    expect(await run(later, { ...toCheck, confirmation: accepted(token) })).toEqual(
      err({
        code: "confirmation_invalid",
        reason: "books_changed",
        changed: [],
        gone: [],
        found: { previewed: 3, now: 4 },
        libraryId: LIB,
      }),
    );
    expect(later.writes).toEqual([]);
  });

  it("writes nothing when another Book takes the place of one the Preview counted", async () => {
    const token = await previewToken(library([book(1), book(2), book(3), book(4)], [1, 2, 3]));
    const later = library([book(1), book(2), book(3), book(4)], [1, 2, 4]);
    expect(await run(later, { ...toCheck, confirmation: accepted(token) })).toMatchObject({
      ok: false,
      error: { reason: "books_changed", found: { previewed: 3, now: 3 } },
    });
    expect(later.writes).toEqual([]);
  });

  it("writes nothing when a matched Book was edited before the Confirmation", async () => {
    const token = await previewToken(library([book(1), book(2)]));
    const later = library([book(1), book(2, ["Python"], EDITED)]);
    expect(await run(later, { ...toCheck, confirmation: accepted(token) })).toMatchObject({
      ok: false,
      error: { code: "confirmation_invalid", reason: "books_changed" },
    });
    expect(later.writes).toEqual([]);
  });

  it("writes nothing when the query finds no Book any more", async () => {
    const token = await previewToken(library([book(1)]));
    const later = library([book(1)], []);
    expect(await run(later, { ...toCheck, confirmation: accepted(token) })).toMatchObject({
      ok: false,
      error: { reason: "books_changed", found: { previewed: 1, now: 0 } },
    });
  });

  it("refuses a Confirmation for another query, and writes nothing", async () => {
    const server = library([book(1)]);
    const token = await previewToken(server);
    expect(await run(server, { ...toCheck, query: "tags:Go", confirmation: accepted(token) })).toEqual(
      err({ code: "confirmation_invalid", reason: "other_call" }),
    );
    expect(server.writes).toEqual([]);
  });

  it("refuses a Confirmation for another change of the same query", async () => {
    const server = library([book(1)]);
    const token = await previewToken(server);
    expect(await run(server, { query: QUERY, addTags: ["other"], confirmation: accepted(token) })).toEqual(
      err({ code: "confirmation_invalid", reason: "other_call" }),
    );
  });

  it("refuses a book_ids Confirmation passed with a query, and a query one passed with book_ids", async () => {
    const server = library([book(1)]);
    const byIds = await previewToken(server, { ids: [1], addTags: ["to-check"] });
    const byQuery = await previewToken(server);
    expect([
      await run(server, { ...toCheck, confirmation: accepted(byIds) }),
      await run(server, { ids: [1], addTags: ["to-check"], confirmation: accepted(byQuery) }),
    ]).toEqual([
      err({ code: "confirmation_invalid", reason: "other_call" }),
      err({ code: "confirmation_invalid", reason: "other_call" }),
    ]);
  });

  it("refuses a search Confirmation past its expiry", async () => {
    const server = library([book(1)]);
    const token = await previewToken(server);
    expect(await run(server, { ...toCheck, confirmation: accepted(token) }, NOW + CONFIRMATION_TTL_MS)).toEqual(
      err({ code: "confirmation_invalid", reason: "expired" }),
    );
  });

  it("writes nothing when the human declines, and names the query", async () => {
    const server = library([book(1)]);
    const token = await previewToken(server);
    expect(await run(server, { ...toCheck, confirmation: { token, accepted: false } })).toEqual({
      ok: true,
      value: { outcome: "declined", libraryId: LIB, bookIds: [], query: QUERY },
    });
    expect(server.writes).toEqual([]);
  });
});

/** A Calibre that answers at most 100 ids per search page. */
class HundredAPage extends FakeContentServer {
  constructor(private readonly inner: FakeContentServer) {
    super();
  }

  override libraryInfo() {
    return this.inner.libraryInfo();
  }

  override bookSummaries(libraryId: string, ids: readonly number[]) {
    return this.inner.bookSummaries(libraryId, ids);
  }

  override search(libraryId: string, query: string, page: PageRequest) {
    return this.inner.search(libraryId, query, { ...page, limit: Math.min(page.limit, 100) });
  }
}

/** A Library whose `genre:x`, a word that names no Field, finds `count` Books. */
const genreShelf = (count: number): FakeContentServer =>
  new FakeContentServer({
    info: { libraries: [aLibrary({ id: LIB, name: LIB })], defaultLibraryId: LIB },
    books: { [LIB]: range(1, count).map((id) => book(id)) },
    matches: { [LIB]: { "genre:x": range(1, count) } },
  });

describe("updateBooks over a query at the cap (#464)", () => {
  it("hints the Preview of exactly 500 Books", async () => {
    const result = await run(genreShelf(500), { query: "genre:x", addTags: ["to-check"] });
    expect(result).toMatchObject({ ok: true, value: { hints: [expect.stringMatching(/^`genre:`/)] } });
  });

  it("reads no search terms for a refusal that carries no hint", async () => {
    const server = genreShelf(501);
    const result = await run(server, { query: "genre:x", addTags: ["to-check"] });
    expect(result).toMatchObject({ ok: false, error: { reason: "too_many_matches" } });
    expect(server.searchTermCalls).toEqual([]);
  });
});

describe("updateBooks over a query with filler words (#466)", () => {
  it("gives the Selection no filler-word hint, which only calibre_find_books gives", async () => {
    const server = new FakeContentServer({
      info: { libraries: [aLibrary({ id: LIB, name: LIB })], defaultLibraryId: LIB },
      books: { [LIB]: [book(1)] },
      matches: { [LIB]: { "books about python": [1] } },
    });
    const result = await run(server, { query: "books about python", addTags: ["to-check"] });
    expect(result).toMatchObject({ ok: true });
    expect(result).not.toHaveProperty("value.hints");
  });
});

describe("updateBooks over a query that changes nothing (#635)", () => {
  const UNKNOWN = "genre:x or tags:python";
  const tagged = (): FakeContentServer =>
    new FakeContentServer({
      info: { libraries: [aLibrary({ id: LIB, name: LIB })], defaultLibraryId: LIB },
      books: { [LIB]: [book(1, ["to-check"])] },
      matches: { [LIB]: { [UNKNOWN]: [1] } },
    });

  it("keeps the Search hints of its query", async () => {
    expect(await run(tagged(), { query: UNKNOWN, addTags: ["to-check"] })).toMatchObject({
      ok: true,
      value: {
        outcome: "nothing_to_change",
        hints: [expect.stringMatching(/^`genre:` is not a Field .* Nearest: tags:\.$/)],
      },
    });
  });

  it("has no hints for a book_ids Selection", async () => {
    const result = await run(tagged(), { ids: [1], addTags: ["to-check"] });
    expect(result).toMatchObject({ ok: true, value: { outcome: "nothing_to_change" } });
    expect(result).not.toHaveProperty("value.hints");
  });
});
