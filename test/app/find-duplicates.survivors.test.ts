// Use-case seam: what the mutation run of #490 showed the first tests left open: Content Server
// failures, a Library past the first search page and at the cap's edge, the facts of larger groups,
// and the values a Book of a group shows.
import { describe, expect, it } from "vitest";
import { findDuplicates, type FindDuplicatesRequest } from "../../src/app/find-duplicates.js";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import type { Book } from "../../src/domain/book/book.js";
import type { PageRequest } from "../../src/domain/book/search.js";
import type { ContentServerError } from "../../src/domain/content-server/content-server-error.js";
import {
  MAX_COMPARED_BOOKS,
  type DuplicateGroupReport,
  type DuplicateRun,
} from "../../src/domain/curation/duplicate-run.js";
import { err } from "../../src/domain/kernel/result.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";

const myBooks = aLibrary({ id: "My_Books", name: "My Books" });
const timeout: ContentServerError = { code: "timeout", retryable: true, url: "http://localhost:8080", attempts: 3 };

const over = (server: FakeContentServer) => ({
  server,
  libraries: createLibraryResolver({ server }),
  settings: { writeEnabled: true },
});

const serving = (books: Book[], matches: Record<string, number[]> = {}) =>
  new FakeContentServer({
    info: { libraries: [myBooks], defaultLibraryId: myBooks.id },
    books: { [myBooks.id]: books },
    matches: { [myBooks.id]: matches },
  });

async function run(server: FakeContentServer, request: Partial<FindDuplicatesRequest> = {}): Promise<DuplicateRun> {
  const result = await findDuplicates(over(server), { limit: 20, ...request });
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return result.value;
}

/** The one group of a run of one group. */
async function onlyGroup(books: Book[]): Promise<DuplicateGroupReport | undefined> {
  const { groups } = await run(serving(books));
  expect(groups).toHaveLength(1);
  return groups[0];
}

/** A Content Server whose searches after the first one time out. */
class SecondSearchFails extends FakeContentServer {
  #searched = 0;

  override search(libraryId: string, query: string, page: PageRequest) {
    this.#searched += 1;
    return this.#searched > 1 ? Promise.resolve(err(timeout)) : super.search(libraryId, query, page);
  }
}

const failed = { ok: false, error: { ...timeout, libraryId: "My_Books" } };

describe("findDuplicates: Content Server failures", () => {
  it("answers a failed search with the failure, in the Library it resolved", async () => {
    const server = serving([aBook()]);
    server.failSearchWith(timeout);
    expect(await findDuplicates(over(server), { limit: 20 })).toEqual(failed);
  });

  it("answers a failed Book summaries read with the failure, in the Library it resolved", async () => {
    const server = serving([aBook()]);
    server.failSummariesWith(timeout);
    expect(await findDuplicates(over(server), { limit: 20 })).toEqual(failed);
  });

  it("answers a failed second search page, and a failed query search, with the failure", async () => {
    const many = Array.from({ length: 101 }, (_, i) => aBook({ id: i + 1 }));
    const books = new SecondSearchFails({
      info: { libraries: [myBooks], defaultLibraryId: myBooks.id },
      books: { [myBooks.id]: many },
    });
    expect(await findDuplicates(over(books), { limit: 20 })).toEqual(failed);
    const query = new SecondSearchFails({
      info: { libraries: [myBooks], defaultLibraryId: myBooks.id },
      books: { [myBooks.id]: [aBook({ id: 1 })] },
    });
    expect(await findDuplicates(over(query), { limit: 20, query: 'tags:"go"' })).toEqual(failed);
  });

  it("answers a Library this server does not serve as library_not_found", async () => {
    const result = await findDuplicates(over(serving([aBook()])), { limit: 20, library: "Nope" });
    expect(result.ok ? undefined : result.error.code).toBe("library_not_found");
  });
});

describe("findDuplicates: the size of the Library", () => {
  it("reads every Book of a Library past the first search page, each once", async () => {
    const filler = Array.from({ length: 140 }, (_, i) => aBook({ id: i + 1, title: `Filler ${i + 1}` }));
    const late = [aBook({ id: 150, title: "Dune" }), aBook({ id: 151, title: "Dune" })];
    const result = await run(serving([...filler, ...late]));
    expect(result.groups.map((g) => g.books.map((b) => b.id))).toEqual([[150, 151]]);
    expect(result).toMatchObject({ compared: 142, libraryBooks: 142, selected: 142 });
  });

  it(`compares a Library of exactly ${MAX_COMPARED_BOOKS} Books`, async () => {
    const books = Array.from({ length: MAX_COMPARED_BOOKS }, (_, i) => aBook({ id: i + 1, title: `Title ${i + 1}` }));
    const result = await run(serving(books));
    expect(result).toMatchObject({ capped: false, compared: MAX_COMPARED_BOOKS });
  });

  it("names the book_ids no Book has in a Library too large to compare whole", async () => {
    const books = Array.from({ length: MAX_COMPARED_BOOKS + 1 }, (_, i) => aBook({ id: i + 1, title: `T${i + 1}x` }));
    const result = await run(serving(books), { bookIds: [1, 99_999] });
    expect(result).toMatchObject({ capped: false, notFound: [99_999], selected: 1 });
  });

  it("names no book_ids as not found for a query", async () => {
    const result = await run(serving([aBook({ id: 1 }), aBook({ id: 2 })], { 'tags:"go"': [1] }), {
      query: 'tags:"go"',
    });
    expect(result).toMatchObject({ notFound: [], selected: 1 });
  });
});

describe("findDuplicates: the facts of a group", () => {
  it("shares authors written in another case or with spaces around them", async () => {
    const group = await onlyGroup([
      aBook({ id: 1, title: "Emma", authors: ["Jane Austen"] }),
      aBook({ id: 2, title: "emma", authors: [" jane austen "] }),
    ]);
    expect(group?.shared.map((f) => f.fact)).toContain("same_authors");
  });

  it("never reads two different author lists as the same authors", async () => {
    const isbn = { isbn: "9780132350884" };
    const group = await onlyGroup([
      aBook({ id: 1, title: "Emma", authors: ["Ab", "C"], identifiers: isbn }),
      aBook({ id: 2, title: "Other", authors: ["A", "Bc"], identifiers: isbn }),
    ]);
    expect(group?.shared.map((f) => f.fact)).toEqual(["same_isbn"]);
  });

  it("names no languages difference for a Book with no languages", async () => {
    const group = await onlyGroup([
      aBook({ id: 1, title: "Emma", formats: ["PDF"] }),
      aBook({ id: 2, title: "Emma", languages: [] }),
    ]);
    expect(group?.differ).toEqual([]);
  });

  it("names the Books whose languages differ in id order", async () => {
    const group = await onlyGroup([
      aBook({ id: 1, title: "Emma", formats: ["PDF"] }),
      aBook({ id: 2, title: "Emma", languages: ["fra"], formats: ["AZW3"] }),
      aBook({ id: 3, title: "Emma", formats: ["MOBI"] }),
    ]);
    expect(group?.differ).toEqual([{ fact: "languages_differ", bookIds: [1, 2, 3], value: null }]);
  });

  it("names every Book one work joins, though two of them are years apart", async () => {
    const isbn = { isbn: "9780132350884" };
    const group = await onlyGroup([
      aBook({ id: 1, title: "Go", published: "2019-06-01T00:00:00+00:00", identifiers: isbn, formats: ["PDF"] }),
      aBook({ id: 2, title: "Go", published: "2020-06-01T00:00:00+00:00", formats: ["AZW3"] }),
      aBook({ id: 3, title: "Go", published: "2021-06-01T00:00:00+00:00", identifiers: isbn }),
    ]);
    expect(group?.shared.find((f) => f.fact === "same_work")?.bookIds).toEqual([1, 2, 3]);
  });

  it("gives each work a group joins by one ISBN its own same_work fact, in id order", async () => {
    const isbn = { isbn: "9780132350884" };
    const group = await onlyGroup([
      aBook({ id: 1, title: "Clean Code", identifiers: isbn, formats: ["PDF"] }),
      aBook({ id: 2, title: "Agile Craft", identifiers: isbn, formats: ["AZW3"] }),
      aBook({ id: 3, title: "Clean Code", formats: ["MOBI"] }),
      aBook({ id: 4, title: "Agile Craft", formats: ["TXT"] }),
    ]);
    expect(group?.shared.filter((f) => f.fact === "same_work").map((f) => f.bookIds)).toEqual([
      [1, 3],
      [2, 4],
    ]);
  });

  it("names each same_work set in id order, the sets by their lowest id", async () => {
    const isbn = { isbn: "9780132350884" };
    const group = await onlyGroup([
      aBook({ id: 1, title: "Clean Code", identifiers: isbn, formats: ["PDF"] }),
      aBook({ id: 2, title: "Agile Craft", identifiers: isbn, formats: ["AZW3"] }),
      aBook({ id: 3, title: "Agile Craft", formats: ["MOBI"] }),
      aBook({ id: 4, title: "Clean Code", formats: ["TXT"] }),
    ]);
    expect(group?.shared.filter((f) => f.fact === "same_work").map((f) => f.bookIds)).toEqual([
      [1, 4],
      [2, 3],
    ]);
  });

  it("names the Books of one work in id order when a later Book joins two of its sets", async () => {
    const isbn = { isbn: "9780132350884" };
    const go = (id: number, year: number) =>
      aBook({ id, title: "Go", identifiers: isbn, published: `${year}-06-01T00:00:00+00:00` });
    const group = await onlyGroup([go(1, 2019), go(2, 2022), go(3, 2020), go(4, 2021)]);
    expect(group?.shared.find((f) => f.fact === "same_work")?.bookIds).toEqual([1, 2, 3, 4]);
  });

  it("lists the Formats two Books both have in name order", async () => {
    const group = await onlyGroup([
      aBook({ id: 1, title: "Emma", formats: ["PDF", "EPUB"] }),
      aBook({ id: 2, title: "Emma", formats: ["PDF", "EPUB"] }),
    ]);
    expect(group?.differ.map((f) => f.value)).toEqual(["EPUB", "PDF"]);
  });

  it("names no edition on one side when both titles name the same edition", async () => {
    const group = await onlyGroup([
      aBook({ id: 1, title: "Go 2nd Edition", formats: ["PDF"] }),
      aBook({ id: 2, title: "Go, Second Edition" }),
    ]);
    expect(group?.differ.map((f) => f.fact)).toEqual(["titles_differ"]);
  });

  it("reads a title with no letters or digits that shares an ISBN, naming no edition for it", async () => {
    const isbn = { isbn: "9780132350884" };
    const group = await onlyGroup([
      aBook({ id: 1, title: "Go 2nd Edition", identifiers: isbn, formats: ["PDF"] }),
      aBook({ id: 2, title: "???", identifiers: isbn }),
    ]);
    expect(group?.differ.find((f) => f.fact === "edition_on_one_side")).toEqual({
      fact: "edition_on_one_side",
      bookIds: [1],
      value: "2",
    });
  });
});

describe("findDuplicates: a Book of a group", () => {
  it("shows a blank ISBN as none", async () => {
    const group = await onlyGroup([
      aBook({ id: 1, title: "Emma", identifiers: { isbn: "  " } }),
      aBook({ id: 2, title: "Emma" }),
    ]);
    expect(group?.books.map((b) => b.isbn)).toEqual([null, null]);
  });
});
