// Use-case seam: calibre_find_duplicates over FakeContentServer (#490, Spec #483): which Books form
// which Duplicate groups with which verdict, what they share and where they differ, the Target Book
// and the rule that decided it, a query or book_ids selection compared with the whole Library, the
// cap, pages continued by a Cursor, and a Cursor reused with other arguments refused.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { findDuplicates, type FindDuplicatesRequest } from "../../src/app/find-duplicates.js";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import type { Book } from "../../src/domain/book/book.js";
import type { PageRequest } from "../../src/domain/book/search.js";
import {
  MAX_COMPARED_BOOKS,
  type DuplicateGroupReport,
  type DuplicateRun,
} from "../../src/domain/curation/duplicate-run.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";

const myBooks = aLibrary({ id: "My_Books", name: "My Books" });
const work = aLibrary({ id: "Work", name: "Work" });

/** The use-case's ports over one fake Content Server, with the real LibraryResolver over it. */
const over = (server: FakeContentServer, writeEnabled = true) => ({
  server,
  libraries: createLibraryResolver({ server }),
  settings: { writeEnabled },
});

function serving(books: Book[], matches: Record<string, number[]> = {}): FakeContentServer {
  return new FakeContentServer({
    info: { libraries: [myBooks, work], defaultLibraryId: myBooks.id },
    books: { [myBooks.id]: books, [work.id]: [aBook({ id: 1, title: "Alone" })] },
    matches: { [myBooks.id]: matches },
  });
}

async function run(server: FakeContentServer, request: Partial<FindDuplicatesRequest> = {}): Promise<DuplicateRun> {
  const result = await findDuplicates(over(server), { limit: 20, ...request });
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return result.value;
}

/** A group as its Book ids and verdict. */
const shapeOf = (group: DuplicateGroupReport) => ({ ids: group.books.map((b) => b.id), verdict: group.verdict });

const AUTHOR = ["Russ McKendrick"];

describe("findDuplicates: the Duplicate groups", () => {
  it("groups a Library's Duplicates with their verdicts, ordered by their lowest Book id", async () => {
    const books = [
      aBook({ id: 990, title: "Learn Ansible", authors: AUTHOR }),
      aBook({ id: 543, title: "Learn Ansible - Second Edition: Automate", authors: AUTHOR }),
      aBook({ id: 10, title: "Clean Code", authors: ["Robert C. Martin"], identifiers: { isbn: "0306406152" } }),
      aBook({
        id: 11,
        title: "Agile Craftsmanship",
        authors: ["Robert C. Martin"],
        identifiers: { isbn: "9780306406157" },
      }),
      aBook({ id: 19, title: "Candide", authors: ["Voltaire"], languages: ["fra"] }),
      aBook({ id: 20, title: "Candide", authors: ["Voltaire"], languages: ["eng"] }),
      aBook({ id: 30, title: "Dune", authors: ["Frank Herbert"] }),
    ];
    const result = await run(serving(books));
    expect(result.groups.map(shapeOf)).toEqual([
      { ids: [10, 11], verdict: "same" },
      { ids: [19, 20], verdict: "same" },
      { ids: [543, 990], verdict: "edition?" },
    ]);
    expect(result).toMatchObject({ total: 3, compared: 7, libraryBooks: 7, selected: 7, capped: false });
  });

  it("reports no group for two volumes of one work, whose titles number them in an aside (#862)", async () => {
    const books = [
      aBook({ id: 19, title: "Candide (Book 1)", authors: ["Voltaire"] }),
      aBook({ id: 20, title: "Candide (Book 2)", authors: ["Voltaire"] }),
      aBook({ id: 21, title: "Candide [Book II]", authors: ["Voltaire"] }),
    ];
    const whole = await run(serving(books));
    const chosen = await run(serving(books), { bookIds: [19] });
    expect([whole.groups.map(shapeOf), chosen.groups]).toEqual([[{ ids: [20, 21], verdict: "same" }], []]);
  });

  it("gives each Book of a group its id, title, authors, Formats, ISBN, publication day and languages", async () => {
    const books = [
      aBook({
        id: 8,
        title: "Pride and Prejudice",
        authors: ["Jane Austen"],
        formats: ["EPUB", "PDF"],
        identifiers: { isbn: "9780141439518", gutenberg: "1342" },
        published: "1998-05-31T21:00:00+00:00",
      }),
      aBook({
        id: 16,
        title: "Pride & Prejudice: A Novel",
        authors: ["Jane Austen"],
        identifiers: { isbn: "0141439513" },
      }),
    ];
    const [group] = (await run(serving(books))).groups;
    expect(group?.books).toEqual([
      {
        id: 8,
        title: "Pride and Prejudice",
        authors: ["Jane Austen"],
        formats: ["EPUB", "PDF"],
        isbn: "9780141439518",
        published: "1998-06-01",
        languages: ["eng"],
        selected: true,
        annotationCount: 0,
      },
      {
        id: 16,
        title: "Pride & Prejudice: A Novel",
        authors: ["Jane Austen"],
        formats: ["EPUB"],
        isbn: "0141439513",
        published: null,
        languages: ["eng"],
        selected: true,
        annotationCount: 0,
      },
    ]);
  });

  it("says what a same-ISBN pair shares and that its titles differ and both have a Format", async () => {
    const books = [
      aBook({ id: 10, title: "Clean Code", authors: ["Robert C. Martin"], identifiers: { isbn: "0306406152" } }),
      aBook({
        id: 11,
        title: "Agile Craftsmanship",
        authors: ["Robert C. Martin"],
        identifiers: { isbn: "9780306406157" },
      }),
    ];
    const [group] = (await run(serving(books))).groups;
    expect(group?.shared).toEqual([
      { fact: "same_isbn", bookIds: [10, 11], value: "9780306406157" },
      { fact: "same_authors", bookIds: [10, 11], value: null },
    ]);
    expect(group?.differ).toEqual([
      { fact: "both_have_format", bookIds: [10, 11], value: "EPUB", sizes: [15, 15] },
      { fact: "titles_differ", bookIds: [10, 11], value: null },
    ]);
  });

  it("says a print and an ebook edition are the same work with two ISBNs, both in PDF", async () => {
    const title = "Architecting Data and Machine Learning Platforms";
    const authors = ["Marco Tranquillin", "Valliappa Lakshmanan", "Firat Tekiner"];
    const published = "2023-10-12T00:00:00+00:00";
    const books = [
      aBook({ id: 327, title, authors, formats: ["PDF"], identifiers: { isbn: "9780132350884" }, published }),
      aBook({ id: 1429, title, authors, formats: ["PDF"], identifiers: { isbn: "9780306406157" }, published }),
    ];
    const [group] = (await run(serving(books))).groups;
    expect(group?.verdict).toBe("same");
    expect(group?.shared).toEqual([
      { fact: "same_work", bookIds: [327, 1429], value: null },
      { fact: "same_authors", bookIds: [327, 1429], value: null },
      { fact: "same_published_year", bookIds: [327, 1429], value: "2023" },
    ]);
    expect(group?.differ).toEqual([
      { fact: "isbns_differ", bookIds: [327, 1429], value: null },
      { fact: "both_have_format", bookIds: [327, 1429], value: "PDF", sizes: [15, 16] },
    ]);
  });

  it("flags languages that differ, and the edition one title names, among the differences", async () => {
    const translation = [
      aBook({ id: 19, title: "Candide", authors: ["Voltaire"], formats: ["PDF"], languages: ["fra"] }),
      aBook({ id: 20, title: "Candide", authors: ["Voltaire"], languages: ["eng"] }),
    ];
    const editions = [
      aBook({ id: 543, title: "Learn Ansible - Second Edition: Automate", authors: AUTHOR, formats: ["PDF"] }),
      aBook({ id: 990, title: "Learn Ansible", authors: AUTHOR }),
    ];
    const [byLanguage] = (await run(serving(translation))).groups;
    expect(byLanguage?.differ).toEqual([{ fact: "languages_differ", bookIds: [19, 20], value: null }]);
    const [byEdition] = (await run(serving(editions))).groups;
    expect(byEdition?.differ).toEqual([
      { fact: "edition_on_one_side", bookIds: [543], value: "2" },
      { fact: "titles_differ", bookIds: [543, 990], value: null },
    ]);
  });

  it("names publication years that differ, and shares none of them", async () => {
    const books = [
      aBook({ id: 1, title: "Go", authors: ["A"], formats: ["PDF"], published: "2019-06-01T00:00:00+00:00" }),
      aBook({ id: 2, title: "Go", authors: ["A"], published: "2020-06-01T00:00:00+00:00" }),
    ];
    const [group] = (await run(serving(books))).groups;
    expect(group?.shared.map((f) => f.fact)).toEqual(["same_work", "same_authors"]);
    expect(group?.differ).toEqual([{ fact: "published_years_differ", bookIds: [1, 2], value: null }]);
  });
});

/** A Book titled Go by A: all such Books are Duplicates. */
const go = (over: Partial<Book>) => aBook({ title: "Go", authors: ["A"], ...over });

describe("findDuplicates: the Target Book", () => {
  it("keeps the Book with the most Formats, the rest as Source Books", async () => {
    const books = [go({ id: 1 }), go({ id: 2, formats: ["EPUB", "PDF"] }), go({ id: 3 })];
    const [group] = (await run(serving(books))).groups;
    expect(group).toMatchObject({ targetId: 2, targetRule: "formats", sourceIds: [1, 3] });
  });

  it("keeps the Book with a checksum-valid ISBN when the Formats tie", async () => {
    const books = [
      go({ id: 1, identifiers: { isbn: "9780132350885" } }),
      go({ id: 2, identifiers: { isbn: "9780132350884" } }),
    ];
    const [group] = (await run(serving(books))).groups;
    expect(group).toMatchObject({ targetId: 2, targetRule: "isbn", sourceIds: [1] });
  });

  it("keeps the Book with more filled Fields when the Formats and ISBNs tie", async () => {
    const books = [go({ id: 1 }), go({ id: 2, publisher: "O'Reilly", tags: ["go"] })];
    const [group] = (await run(serving(books))).groups;
    expect(group).toMatchObject({ targetId: 2, targetRule: "fields", sourceIds: [1] });
  });

  it("keeps the lower id when everything else ties", async () => {
    const books = [go({ id: 7 }), go({ id: 4 })];
    const [group] = (await run(serving(books))).groups;
    expect(group).toMatchObject({ targetId: 4, targetRule: "lowest_id", sourceIds: [7] });
  });
});

/** Another pair of Duplicates, Books 5 and 6. */
const otherPair = () => [
  aBook({ id: 5, title: "Dune", authors: ["F"] }),
  aBook({ id: 6, title: "Dune", authors: ["F"] }),
];

describe("findDuplicates: the selection", () => {
  const title = "Architecting Data and Machine Learning Platforms";
  const pair = () => [
    aBook({ id: 327, title, authors: ["Marco Tranquillin"] }),
    aBook({ id: 1429, title, authors: ["Marco Tranquillin"] }),
  ];

  it("finds the copy of the one Book book_ids names, and marks it outside the selection", async () => {
    const result = await run(serving([...pair(), ...otherPair()]), { bookIds: [327] });
    expect(result.groups.map(shapeOf)).toEqual([{ ids: [327, 1429], verdict: "same" }]);
    expect(result.groups[0]?.books.map((b) => [b.id, b.selected])).toEqual([
      [327, true],
      [1429, false],
    ]);
    expect(result).toMatchObject({ bookIds: [327], query: null, selected: 1, compared: 4, total: 1 });
  });

  it("compares the Books a Calibre query finds with the whole Library", async () => {
    const server = serving([...pair(), ...otherPair()], { 'tags:"ml"': [1429] });
    const result = await run(server, { query: 'tags:"ml"' });
    expect(result.groups.map(shapeOf)).toEqual([{ ids: [327, 1429], verdict: "same" }]);
    expect(result.groups[0]?.books.map((b) => [b.id, b.selected])).toEqual([
      [327, false],
      [1429, true],
    ]);
    expect(result).toMatchObject({ query: 'tags:"ml"', bookIds: null, selected: 1, compared: 4 });
  });

  it("names the book_ids no Book has", async () => {
    const result = await run(serving(pair()), { bookIds: [99_999, 327] });
    expect(result).toMatchObject({ notFound: [99_999], selected: 1, total: 1 });
  });

  it("reads the whole Library with one search, and names no book_ids as not found", async () => {
    const server = serving(pair());
    expect(await run(server)).toMatchObject({ selected: 2, notFound: [] });
    expect(server.searches).toHaveLength(1);
  });

  it("refuses a call that names Books both by query and by book_ids", async () => {
    const result = await findDuplicates(over(serving(pair())), { query: "tags:x", bookIds: [327], limit: 20 });
    expect(result).toEqual({ ok: false, error: { code: "invalid_input", reason: "selection_both" } });
  });

  it("finds the Duplicates of the Library the call names", async () => {
    const result = await run(serving(pair()), { library: "Work" });
    expect(result).toMatchObject({ libraryId: "Work", compared: 1, total: 0, groups: [] });
  });

  it("says when nothing was found, with how many Books were compared", async () => {
    const books = [
      aBook({ id: 1, title: "Dune" }),
      aBook({ id: 2, title: "Emma" }),
      aBook({ id: 3, title: "Ulysses" }),
    ];
    const result = await run(serving(books));
    expect(result).toMatchObject({ total: 0, groups: [], compared: 3, nextCursor: null, capped: false });
  });

  it(`compares nothing over every Book of more than ${MAX_COMPARED_BOOKS}, and says it was capped with the count`, async () => {
    const books = Array.from({ length: MAX_COMPARED_BOOKS + 1 }, (_, i) => aBook({ id: i + 1, title: "Same" }));
    const result = await run(serving(books));
    expect(result).toMatchObject({
      capped: true,
      libraryBooks: MAX_COMPARED_BOOKS + 1,
      compared: 0,
      total: 0,
      groups: [],
      nextCursor: null,
    });
  });
});

/** Every page of a run, from its first call, following each Cursor. */
async function walk(server: FakeContentServer, request: Partial<FindDuplicatesRequest> & { limit: number }) {
  const pages = [await run(server, request)];
  for (let cursor = pages[0]?.nextCursor; cursor; cursor = pages.at(-1)?.nextCursor) {
    pages.push(await run(server, { limit: request.limit, cursor }));
  }
  return pages;
}

/** Three pairs of Duplicates: Books 1 and 2, 3 and 4, 5 and 6. */
const threePairs = (skip: number[] = []) =>
  [1, 2, 3, 4, 5, 6].flatMap((id) =>
    skip.includes(id) ? [] : [aBook({ id, title: `Title ${Math.ceil(id / 2)}`, authors: ["A"] })],
  );

/** The Book ids of each group. */
const idsOf = (groups: DuplicateGroupReport[]) => groups.map((g) => g.books.map((b) => b.id));

describe("findDuplicates: pages", () => {
  it("continues a run with its Cursor, after the last group of the page before", async () => {
    const [first, second, third, ...rest] = await walk(serving(threePairs()), { limit: 1 });
    expect([first, second, third].map((page) => page?.groups.map(shapeOf))).toEqual([
      [{ ids: [1, 2], verdict: "same" }],
      [{ ids: [3, 4], verdict: "same" }],
      [{ ids: [5, 6], verdict: "same" }],
    ]);
    expect(rest).toEqual([]);
    expect([first?.total, third?.total, third?.nextCursor]).toEqual([3, 3, null]);
  });

  it("skips no group when a group of an earlier page was merged between calls", async () => {
    const first = await run(serving(threePairs()), { limit: 1 });
    const merged = serving(threePairs([2]));
    const second = await run(merged, { limit: 1, cursor: first.nextCursor ?? "" });
    expect(second.groups.map(shapeOf)).toEqual([{ ids: [3, 4], verdict: "same" }]);
  });

  it("never repeats or skips a group across pages", async () => {
    const titles = fc.constantFrom("Go", "go", "Go 2nd Edition", "Rust", "rust", "Dune", "Emma");
    await fc.assert(
      fc.asyncProperty(fc.array(titles, { maxLength: 30 }), fc.integer({ min: 1, max: 5 }), async (names, limit) => {
        const server = serving(names.map((name, i) => aBook({ id: i + 1, title: name, authors: ["A"] })));
        const whole = await run(server, { limit: 100 });
        const pages = await walk(server, { limit });
        expect(pages.flatMap((page) => idsOf(page.groups))).toEqual(idsOf(whole.groups));
      }),
      { numRuns: 40 },
    );
  });

  it("refuses a Cursor reused with another query, other book_ids or another Library", async () => {
    const server = serving(threePairs(), { 'tags:"go"': [1, 3, 5], 'tags:"rust"': [] });
    const first = await run(server, { query: 'tags:"go"', limit: 1 });
    const cursor = first.nextCursor ?? "";
    const otherRun = { ok: false, error: { code: "invalid_cursor", reason: "other_run" } };
    const reuse = (request: Partial<FindDuplicatesRequest>) =>
      findDuplicates(over(server), { limit: 1, cursor, ...request });
    expect(await reuse({ query: 'tags:"rust"' })).toEqual(otherRun);
    expect(await reuse({ bookIds: [1] })).toEqual(otherRun);
    expect(await reuse({ library: "Work" })).toEqual(otherRun);
  });

  it("continues a Cursor given with the same arguments it came from", async () => {
    const server = serving(threePairs());
    const first = await run(server, { bookIds: [5, 1], limit: 1 });
    const second = await run(server, { bookIds: [1, 5], limit: 1, cursor: first.nextCursor ?? "" });
    expect(second.groups.map(shapeOf)).toEqual([{ ids: [5, 6], verdict: "same" }]);
  });

  it("refuses a Cursor this server did not issue, and another tool's", async () => {
    const server = serving(threePairs());
    const unreadable = await findDuplicates(over(server), { limit: 1, cursor: "not-a-cursor" });
    expect(unreadable).toEqual({ ok: false, error: { code: "invalid_cursor", reason: "unreadable" } });
    const checkCursor = Buffer.from(JSON.stringify({ k: "calibre_check_metadata" })).toString("base64url");
    const other = await findDuplicates(over(server), { limit: 1, cursor: checkCursor });
    expect(other).toEqual({
      ok: false,
      error: { code: "invalid_cursor", reason: "other_tool", tool: "calibre_check_metadata" },
    });
  });
});

describe("findDuplicates: the Write gate", () => {
  it("gives the same groups with writes off, and says writes are off", async () => {
    const off = await findDuplicates(over(serving(threePairs()), false), { limit: 20 });
    const on = await findDuplicates(over(serving(threePairs()), true), { limit: 20 });
    expect(off.ok && off.value.writesOff).toBe(true);
    expect(on.ok && on.value.writesOff).toBe(false);
    expect(off.ok && off.value.groups).toEqual(on.ok && on.value.groups);
  });
});

/** Two Books that are Duplicates of each other. */
const sameTitle = () => [aBook({ id: 1, title: "Same" }), aBook({ id: 2, title: "Same" })];

describe("findDuplicates: the Search hints of its query (#635)", () => {
  const QUERY = "genre:x or tags:python";
  const UNKNOWN_GENRE = /^`genre:` is not a Field .* Nearest: tags:\.$/;
  const SUPER_QUOTED = String.raw`tags:"""~\\(a\\)"""`;

  it("hints a word that names no Field, beside the groups of the Books the query finds", async () => {
    const result = await run(serving(sameTitle(), { [QUERY]: [1] }), { query: QUERY });
    expect(result).toMatchObject({ selected: 1, total: 1, hints: [expect.stringMatching(UNKNOWN_GENRE)] });
  });

  it("hints by how many Books the query finds", async () => {
    expect(await run(serving(sameTitle(), { [SUPER_QUOTED]: [] }), { query: SUPER_QUOTED })).toMatchObject({
      hints: [expect.stringMatching(/one backslash is enough/)],
    });
    expect(await run(serving(sameTitle(), { [SUPER_QUOTED]: [1] }), { query: SUPER_QUOTED })).toMatchObject({
      hints: [],
    });
  });

  it("gives no filler-word hint, which points at a search of Book text", async () => {
    const server = serving(sameTitle(), { "books about python": [1] });
    expect(await run(server, { query: "books about python" })).toMatchObject({ selected: 1, hints: [] });
  });

  it("gives no hints for a run by book_ids", async () => {
    expect(await run(serving(sameTitle()), { bookIds: [1] })).toMatchObject({ hints: [] });
  });

  it("gives no hints for a run over the whole Library", async () => {
    expect(await run(serving(sameTitle()))).toMatchObject({ selected: 2, hints: [] });
  });

  it("gives no hints in a run capped by its selection", async () => {
    const books = Array.from({ length: MAX_COMPARED_BOOKS + 1 }, (_, i) => aBook({ id: i + 1, title: "Same" }));
    const server = serving(books, { [QUERY]: books.map((book) => book.id) });
    expect(await run(server, { query: QUERY })).toMatchObject({ capped: true, hints: [] });
    // the read is the accepted cost of one Selection service for every caller (#918)
    expect(server.searchTermCalls).toEqual([myBooks.id]);
  });
});

describe("findDuplicates: C, C++ and C# titles (#811)", () => {
  it("groups the copies of one of them, not the three", async () => {
    const titles = ["C Primer Plus", "C++ Primer Plus", "C# Primer Plus", "c++  primer plus"];
    const books = titles.map((title, at) => aBook({ id: at + 1, title, authors: ["Stephen Prata"] }));
    expect((await run(serving(books))).groups.map(shapeOf)).toEqual([{ ids: [2, 4], verdict: "same" }]);
  });
});

/** A Content Server where a Book is added in Calibre after the first search, sorting before every other. */
class BookAddedAfterFirstSearch extends FakeContentServer {
  #searched = 0;

  override async search(libraryId: string, query: string, page: PageRequest) {
    const found = await super.search(libraryId, query, page);
    this.#searched += 1;
    if (this.#searched === 1) this.books.get(libraryId)?.unshift(aBook({ id: 1000, title: "Aardvark" }));
    return found;
  }
}

describe("findDuplicates: a Library that changes while it is read (#837)", () => {
  it("reports no Book as a Duplicate of itself when one is added after the first search", async () => {
    const books = Array.from({ length: 120 }, (_, i) => aBook({ id: i + 1, title: `Filler ${i + 1}` }));
    const server = new BookAddedAfterFirstSearch({
      info: { libraries: [myBooks], defaultLibraryId: myBooks.id },
      books: { [myBooks.id]: books },
    });
    expect(await run(server)).toMatchObject({ groups: [], compared: 120, libraryBooks: 120 });
  });
});
