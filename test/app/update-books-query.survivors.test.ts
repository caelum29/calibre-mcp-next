// Added after the #244 mutation run: how updateBooks reads a search Selection from the Content
// Server: the pages it asks for, the batches of Book summaries, a search that shrinks while it is
// paged, and each read that fails, at the Preview and on Apply.
import { describe, expect, it } from "vitest";
import { createCategoryItems } from "../../src/app/category-items.js";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import { updateBooks, type UpdateBooksRequest } from "../../src/app/update-books.js";
import type { Book } from "../../src/domain/book/book.js";
import type { PageRequest, SearchPage } from "../../src/domain/book/search.js";
import type { ContentServerError } from "../../src/domain/content-server/content-server-error.js";
import { err, ok, type Result } from "../../src/domain/kernel/result.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { FakeSigner } from "../fakes/fake-signer.js";

const NOW = Date.parse("2026-11-30T12:00:00Z");
const LIB = "test-library";
const QUERY = "tags:Python";
const url = "http://localhost:8080";
const timeout: ContentServerError = { code: "timeout", retryable: true, url, attempts: 3 };

const range = (n: number) => Array.from({ length: n }, (_, i) => i + 1);
const book = (id: number): Book => aBook({ id, tags: ["Python"], lastModified: "2026-11-26T07:50:17+00:00" });

interface Script {
  /** Ids per search page at most, as a Calibre that caps `num`. */
  pageCap?: number;
  /** The total the first page reports, when it differs from the Books it then pages through. */
  claimedTotal?: number;
  /** Fail the nth search of QUERY (1-based). */
  failSearch?: number;
  /** Fail the nth Book summaries read (1-based). */
  failSummaries?: number;
}

/** A Calibre with `n` Books matching QUERY, recording each search of it and each summaries batch. */
class Scripted extends FakeContentServer {
  readonly pages: PageRequest[] = [];
  readonly batches: number[] = [];
  readonly #inner: FakeContentServer;

  constructor(
    n: number,
    private readonly script: Script = {},
  ) {
    super();
    this.#inner = new FakeContentServer({
      info: { libraries: [aLibrary({ id: LIB, name: LIB })], defaultLibraryId: LIB },
      books: { [LIB]: range(n).map(book) },
      matches: { [LIB]: { [QUERY]: range(n) } },
    });
  }

  override libraryInfo() {
    return this.#inner.libraryInfo();
  }

  override async search(
    libraryId: string,
    query: string,
    page: PageRequest,
  ): Promise<Result<SearchPage, ContentServerError>> {
    if (query !== QUERY) return this.#inner.search(libraryId, query, page);
    this.pages.push(page);
    if (this.pages.length === this.script.failSearch) return err(timeout);
    const cap = this.script.pageCap ?? page.limit;
    const found = await this.#inner.search(libraryId, query, { ...page, limit: Math.min(page.limit, cap) });
    const total = this.script.claimedTotal;
    return found.ok && total !== undefined ? ok({ ...found.value, total }) : found;
  }

  override bookSummaries(libraryId: string, ids: readonly number[]) {
    this.batches.push(ids.length);
    if (this.batches.length === this.script.failSummaries) return Promise.resolve(err(timeout));
    return this.#inner.bookSummaries(libraryId, ids);
  }

  override setFields(...args: Parameters<FakeContentServer["setFields"]>) {
    return this.#inner.setFields(...args);
  }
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

const toCheck: UpdateBooksRequest = { query: QUERY, addTags: ["to-check"] };

async function tokenOver(server: FakeContentServer): Promise<string> {
  const preview = await run(server, toCheck);
  if (!preview.ok || preview.value.outcome !== "preview") throw new Error(`no Preview: ${JSON.stringify(preview)}`);
  return preview.value.confirmation;
}

const confirmed = (token: string): UpdateBooksRequest => ({ ...toCheck, confirmation: { token, accepted: true } });

describe("updateBooks reading a search Selection", () => {
  it("asks for one page of up to 500, then each page from where the last ended", async () => {
    const server = new Scripted(250, { pageCap: 100 });
    await run(server, toCheck);
    expect(server.pages).toEqual([
      { offset: 0, limit: 500 },
      { offset: 100, limit: 150 },
      { offset: 200, limit: 50 },
    ]);
  });

  it("asks for one page only when the first holds every Book", async () => {
    const server = new Scripted(37);
    await run(server, toCheck);
    expect(server.pages).toEqual([{ offset: 0, limit: 500 }]);
  });

  it("asks for no second page of a search over the cap", async () => {
    const server = new Scripted(501);
    await run(server, toCheck);
    expect(server.pages).toHaveLength(1);
  });

  it("reads the Book summaries 100 ids at a time, and no empty batch", async () => {
    const server = new Scripted(200);
    await run(server, toCheck);
    expect(server.batches.slice(0, 2)).toEqual([100, 100]);
    expect(server.batches).not.toContain(0);
  });

  it("takes the Books a search pages through when it finds fewer than its first page said", async () => {
    const server = new Scripted(100, { pageCap: 100, claimedTotal: 150 });
    expect(await run(server, toCheck)).toMatchObject({ ok: true, value: { found: 100 } });
  });

  it.each<[string, Script]>([
    ["a later search page", { pageCap: 100, failSearch: 2 }],
    ["the Book summaries", { failSummaries: 1 }],
  ])("fails with the error of %s at the Preview, naming the Library", async (_, script) => {
    expect(await run(new Scripted(150, script), toCheck)).toEqual(err({ ...timeout, libraryId: LIB }));
  });
});

describe("updateBooks reading a search Selection again on Apply", () => {
  it.each<[string, Script]>([
    ["the search", { failSearch: 2 }],
    ["the Book summaries", { failSummaries: 2 }],
  ])("fails with the error of %s, naming the Library, and writes nothing", async (_, script) => {
    const server = new Scripted(3, script);
    const result = await run(server, confirmed(await tokenOver(server)));
    expect(result).toEqual(err({ ...timeout, libraryId: LIB }));
  });

  it("refuses when the query now finds more Books than the cap, naming both counts", async () => {
    const token = await tokenOver(new Scripted(3));
    const later = new Scripted(501);
    expect(await run(later, confirmed(token))).toMatchObject({
      ok: false,
      error: { reason: "books_changed", found: { previewed: 3, now: 501 } },
    });
    expect(later.batches).toEqual([]);
  });
});

// Added after the #244 code review: the count is of the Books read, the ones the digest covers.
describe("updateBooks over a query whose Book is gone before it is read", () => {
  it("counts only the Books it read", async () => {
    const server = new FakeContentServer({
      info: { libraries: [aLibrary({ id: LIB, name: LIB })], defaultLibraryId: LIB },
      books: { [LIB]: [book(1), book(2)] },
      matches: { [LIB]: { [QUERY]: [1, 2, 3] } },
    });
    expect(await run(server, toCheck)).toMatchObject({ ok: true, value: { found: 2 } });
  });
});

// Added after the #288 mutation run: Apply counts the Books read too, up to and at the cap.
describe("updateBooks confirming a query whose last Book is gone before it is read", () => {
  it.each([
    ["under the cap", 3],
    ["at the cap", 500],
  ])("holds, since the Preview counted the same Books (%s)", async (_, matched) => {
    const server = new FakeContentServer({
      info: { libraries: [aLibrary({ id: LIB, name: LIB })], defaultLibraryId: LIB },
      books: { [LIB]: range(matched - 1).map(book) },
      matches: { [LIB]: { [QUERY]: range(matched) } },
    });
    const result = await run(server, confirmed(await tokenOver(server)));
    expect(result).toMatchObject({ ok: true, value: { outcome: "updated" } });
  });
});
