// Use-case seam: what the review and mutation run of #492 showed the first tests left open: titles with
// symbols (Calibre ignores punctuation, not symbols), Content Server failures of the per-Book search,
// a search sent once, the selection at the cap's edge and the Search hints of a query there.
import { describe, expect, it } from "vitest";
import { findDuplicates, type FindDuplicatesRequest } from "../../src/app/find-duplicates.js";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import type { Book } from "../../src/domain/book/book.js";
import { foldAccents } from "../../src/domain/book/normalize.js";
import type { PageRequest } from "../../src/domain/book/search.js";
import type { ContentServerError } from "../../src/domain/content-server/content-server-error.js";
import { MAX_COMPARED_BOOKS } from "../../src/domain/curation/duplicate-run.js";
import { formatDuplicateRun } from "../../src/domain/curation/duplicate-run-text.js";
import { err, ok } from "../../src/domain/kernel/result.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";

const myBooks = aLibrary({ id: "My_Books", name: "My Books" });
const timeout: ContentServerError = { code: "timeout", retryable: true, url: "http://localhost:8080", attempts: 3 };
const failed = { ok: false, error: { ...timeout, libraryId: "My_Books" } };

/** As calibre 9.21 matches a title: punctuation and spacing aside, but not symbols (`C++` is not `C`). */
const squash = (text: string): string => foldAccents(text.toLowerCase()).replaceAll(/[\s\p{P}]+/gu, "");

class SearchingServer extends FakeContentServer {
  readonly asked: string[] = [];
  readonly #titles: [number, string][];

  constructor(books: Book[], matches: Record<string, number[]> = {}) {
    super({
      info: { libraries: [myBooks], defaultLibraryId: myBooks.id },
      books: { [myBooks.id]: books },
      matches: { [myBooks.id]: matches },
    });
    this.#titles = books.map((book) => [book.id, squash(book.title)]);
  }

  override search(libraryId: string, query: string, page: PageRequest) {
    const title = /^title:"(.*)"$/.exec(query)?.[1];
    if (title === undefined) return super.search(libraryId, query, page);
    this.asked.push(query);
    const wanted = squash(title);
    const found = this.#titles.filter(([, held]) => held.includes(wanted)).map(([id]) => id);
    return Promise.resolve(ok({ total: found.length, bookIds: found.slice(page.offset, page.offset + page.limit) }));
  }
}

/** The per-Book searches time out. */
class PerBookSearchFails extends SearchingServer {
  override search(libraryId: string, query: string, page: PageRequest) {
    return query.startsWith("title:") ? Promise.resolve(err(timeout)) : super.search(libraryId, query, page);
  }
}

/** The query's own search times out, after the Library was sized. */
class QueryFails extends SearchingServer {
  override search(libraryId: string, query: string, page: PageRequest) {
    return query.startsWith("tags:") ? Promise.resolve(err(timeout)) : super.search(libraryId, query, page);
  }
}

/** Book summaries time out after the first read, the selection's. */
class CandidateReadFails extends SearchingServer {
  #read = 0;

  override bookSummaries(libraryId: string, ids: readonly number[]) {
    this.#read += 1;
    return this.#read > 1 ? Promise.resolve(err(timeout)) : super.bookSummaries(libraryId, ids);
  }
}

const filler = Array.from({ length: MAX_COMPARED_BOOKS + 1 }, (_, i) =>
  aBook({ id: 10_000 + i, title: `Filler zq${i}x`, authors: ["Nobody"] }),
);

const attempt = (server: FakeContentServer, request: Partial<FindDuplicatesRequest>) => {
  const ports = { server, libraries: createLibraryResolver({ server }), settings: { writeEnabled: true } };
  return findDuplicates(ports, { limit: 20, ...request });
};

async function run(server: FakeContentServer, request: Partial<FindDuplicatesRequest>) {
  const result = await attempt(server, request);
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return result.value;
}

const idsOf = (result: Awaited<ReturnType<typeof run>>) => result.groups.map((g) => g.books.map((b) => b.id));

const dunes = () => [aBook({ id: 1, title: "Dune" }), aBook({ id: 2, title: "Dune" })];

describe("findDuplicates over the cap: titles with symbols", () => {
  it.each([
    ["C++ Primer", "C++ Primer"],
    ["C++ Primer, 5th Edition", "C++ Primer"],
  ])("finds the copy of %s", async (selected, other) => {
    const books = [aBook({ id: 1, title: selected }), aBook({ id: 2, title: other })];
    const result = await run(new SearchingServer([...books, ...filler]), { bookIds: [1] });
    expect(idsOf(result)).toEqual([[1, 2]]);
  });
});

describe("findDuplicates over the cap: the per-Book search", () => {
  it("answers a failed search of a Book with the failure", async () => {
    const server = new PerBookSearchFails([...dunes(), ...filler]);
    expect(await attempt(server, { bookIds: [1] })).toEqual(failed);
  });

  it("answers a failed query search and a failed Book summaries read with the failure", async () => {
    const search = new SearchingServer([...dunes(), ...filler]);
    search.failSearchWith(timeout);
    expect(await attempt(search, { query: 'tags:"go"' })).toEqual(failed);
    const summaries = new SearchingServer([...dunes(), ...filler]);
    summaries.failSummariesWith(timeout);
    expect(await attempt(summaries, { bookIds: [1] })).toEqual(failed);
  });

  it("answers a failed query search and a failed read of the candidates with the failure", async () => {
    const books = [...dunes(), ...filler];
    expect(await attempt(new QueryFails(books), { query: 'tags:"go"' })).toEqual(failed);
    expect(await attempt(new CandidateReadFails(books), { bookIds: [1] })).toEqual(failed);
  });

  it("sends each search once, however many Books ask for it", async () => {
    const server = new SearchingServer([...dunes(), ...filler]);
    await run(server, { bookIds: [1, 2] });
    expect(server.asked).toEqual(['title:"Dune"']);
  });

  it("searches on from no candidate that is no Duplicate", async () => {
    const server = new SearchingServer([...dunes(), aBook({ id: 3, title: "Dune Messiah" }), ...filler]);
    await run(server, { bookIds: [1] });
    expect(server.asked).toEqual(['title:"Dune"']);
  });

  it("strips only a leading article from the work title, not one inside a word", async () => {
    const books = [aBook({ id: 1, title: "Banana Bread, 2nd Edition" }), aBook({ id: 2, title: "Banana Bread" })];
    const result = await run(new SearchingServer([...books, ...filler]), { bookIds: [1] });
    expect(idsOf(result)).toEqual([[1, 2]]);
  });

  it("leaves out a candidate that is no Duplicate", async () => {
    const books = [...dunes(), aBook({ id: 3, title: "Dune Messiah" }), aBook({ id: 4, title: "Dune Messiah" })];
    const result = await run(new SearchingServer([...books, ...filler]), { bookIds: [1] });
    expect(idsOf(result)).toEqual([[1, 2]]);
  });
});

describe("findDuplicates over the cap: the selection", () => {
  it("says a capped book_ids selection is too large, not that every Book was asked for", async () => {
    const ids = filler.map((book) => book.id);
    const result = await run(new SearchingServer([...dunes(), ...filler]), { bookIds: ids });
    expect(formatDuplicateRun(result)).toContain(`Capped: the selection holds ${ids.length} Books`);
  });

  it("names no book_ids as not found when every Book is asked for, and hints nothing for book_ids", async () => {
    const server = new SearchingServer([...dunes(), ...filler]);
    expect(await run(server, {})).toMatchObject({ capped: true, notFound: [], hints: [] });
    expect(await run(server, { bookIds: [1] })).toMatchObject({ hints: [] });
  });

  it(`compares a selection of exactly ${MAX_COMPARED_BOOKS} Books`, async () => {
    const ids = filler.slice(0, MAX_COMPARED_BOOKS).map((book) => book.id);
    const result = await run(new SearchingServer([...dunes(), ...filler]), { bookIds: ids });
    expect(result).toMatchObject({ capped: false, selected: MAX_COMPARED_BOOKS });
  });

  it("names no book_ids as not found for a query, and hints a word of it that names no Field", async () => {
    const query = "genre:x or tags:python";
    const result = await run(new SearchingServer([...dunes(), ...filler], { [query]: [1] }), { query });
    expect(result).toMatchObject({ notFound: [], selected: 1, hints: [expect.stringMatching(/`genre:` is not/)] });
  });
});
