// Use-case seam: calibre_find_duplicates in a Library of more than 2000 Books (#492, Spec #483 Q4c): the
// Duplicates of a selection are found by searching the Library per selected Book, the groups are those a
// small Library gives, and a run over every Book or over more than 2000 selected ones is capped.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { findDuplicates, type FindDuplicatesRequest } from "../../src/app/find-duplicates.js";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import type { Book } from "../../src/domain/book/book.js";
import { foldAccents } from "../../src/domain/book/normalize.js";
import type { PageRequest } from "../../src/domain/book/search.js";
import { MAX_COMPARED_BOOKS, type DuplicateRun } from "../../src/domain/curation/duplicate-run.js";
import { ok } from "../../src/domain/kernel/result.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";

const myBooks = aLibrary({ id: "My_Books", name: "My Books" });

/** As Calibre matches text: case, accents, punctuation and spacing aside (probed on calibre 9.21). */
const squash = (text: string): string => foldAccents(text.toLowerCase()).replaceAll(/[^\p{L}\p{N}\p{M}]+/gu, "");

/** A fake that also answers the `title:"…"` and `identifiers:isbn:` searches by the Books it holds. */
class SearchingServer extends FakeContentServer {
  readonly #titles: [number, string, string][];

  constructor(books: Book[], matches: Record<string, number[]> = {}) {
    super({
      info: { libraries: [myBooks], defaultLibraryId: myBooks.id },
      books: { [myBooks.id]: books },
      matches: { [myBooks.id]: matches },
    });
    this.#titles = books.map((book) => [book.id, squash(book.title), book.identifiers["isbn"] ?? ""]);
  }

  #found(query: string): number[] | undefined {
    const title = /^title:"(.*)"$/.exec(query)?.[1];
    if (title !== undefined) {
      const wanted = squash(title);
      return this.#titles.filter(([, held]) => held.includes(wanted)).map(([id]) => id);
    }
    if (!query.startsWith("identifiers:isbn:")) return undefined;
    const isbns = new Set(query.split(" or ").map((term) => term.slice("identifiers:isbn:".length)));
    return this.#titles.filter(([, , isbn]) => isbns.has(isbn)).map(([id]) => id);
  }

  override search(libraryId: string, query: string, page: PageRequest) {
    const found = this.#found(query);
    if (found === undefined) return super.search(libraryId, query, page);
    return Promise.resolve(ok({ total: found.length, bookIds: found.slice(page.offset, page.offset + page.limit) }));
  }
}

/** Books no Duplicate rule or search of these tests matches: they only take the Library over the cap. */
const filler = Array.from({ length: MAX_COMPARED_BOOKS + 1 }, (_, i) =>
  aBook({ id: 10_000 + i, title: `Filler zq${i}x`, authors: ["Nobody"] }),
);

const large = (books: Book[], matches: Record<string, number[]> = {}) =>
  new SearchingServer([...books, ...filler], matches);

async function run(server: FakeContentServer, request: Partial<FindDuplicatesRequest> = {}): Promise<DuplicateRun> {
  const ports = { server, libraries: createLibraryResolver({ server }), settings: { writeEnabled: true } };
  const result = await findDuplicates(ports, { limit: 20, ...request });
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return result.value;
}

/** Each group's Books as [id, selected]. */
const marked = ({ groups }: DuplicateRun) => groups.map((g) => g.books.map((b) => [b.id, b.selected]));

const pairs = () => [
  aBook({ id: 1, title: "Dune", authors: ["F"] }),
  aBook({ id: 2, title: "Dune", authors: ["F"] }),
  aBook({ id: 3, title: "Emma", authors: ["J"] }),
  aBook({ id: 4, title: "Emma", authors: ["J"] }),
];
const total = pairs().length + filler.length;

describe("findDuplicates: a Library of more than 2000 Books", () => {
  it("finds the copy of a Book book_ids names and marks it outside the selection", async () => {
    const result = await run(large(pairs()), { bookIds: [1, 99_999] });
    expect(marked(result)).toEqual([
      [
        [1, true],
        [2, false],
      ],
    ]);
    expect(result).toMatchObject({ capped: false, selected: 1, notFound: [99_999], compared: total });
  });

  it("finds the groups of the Books a Calibre query selects", async () => {
    const result = await run(large(pairs(), { 'tags:"x"': [4] }), { query: 'tags:"x"' });
    expect(marked(result)).toEqual([
      [
        [3, false],
        [4, true],
      ],
    ]);
    expect(result).toMatchObject({ capped: false, selected: 1, libraryBooks: total });
  });

  it("lists every Book of a group, also one only a copy of the selected Book leads to", async () => {
    const books = [
      aBook({ id: 1, title: "Clean Code", identifiers: { isbn: "9780306406157" } }),
      aBook({ id: 2, title: "Agile Craftsmanship", identifiers: { isbn: "9780306406157" } }),
      aBook({ id: 3, title: "Agile Craftsmanship" }),
    ];
    const result = await run(large(books), { bookIds: [1] });
    expect(result.groups.map((g) => g.books.map((b) => b.id))).toEqual([[1, 2, 3]]);
  });

  it.each([
    ["Learn Ansible - Second Edition: Automate", "Learn Ansible"],
    ["The Rust Programming Language", "Rust Programming Language, 2nd Edition"],
    ["Excel 2019", "Excel"],
  ])("finds the shorter titled copy of %s", async (selected, other) => {
    const books = [aBook({ id: 1, title: selected }), aBook({ id: 2, title: other })];
    const result = await run(large(books), { bookIds: [1] });
    expect(result.groups.map((g) => g.books.map((b) => b.id))).toEqual([[1, 2]]);
  });

  it("caps a run over every Book, with the Library's size", async () => {
    const result = await run(large(pairs()));
    expect(result).toMatchObject({ capped: true, libraryBooks: total, compared: 0, selected: 0, groups: [] });
  });

  it("caps a selection of more than 2000 Books, with how many it holds", async () => {
    const ids = filler.map((book) => book.id);
    const byIds = await run(large(pairs()), { bookIds: ids });
    const byQuery = await run(large(pairs(), { 'tags:"all"': ids }), { query: 'tags:"all"' });
    for (const result of [byIds, byQuery]) {
      expect(result).toMatchObject({ capped: true, selected: ids.length, compared: 0, groups: [] });
    }
  });

  it("pages the groups, never repeating or skipping one", async () => {
    const server = large(pairs());
    const first = await run(server, { bookIds: [1, 3], limit: 1 });
    const second = await run(server, { bookIds: [1, 3], limit: 1, cursor: first.nextCursor ?? "" });
    expect([first, second].map((page) => page.groups.map((g) => g.books.map((b) => b.id)))).toEqual([
      [[1, 2]],
      [[3, 4]],
    ]);
    expect(second).toMatchObject({ total: 2, nextCursor: null });
  });
});

const bookFields = fc.record({
  title: fc.constantFrom(
    "Go",
    "go",
    "The Go",
    "Go 2nd Edition",
    "Go: Basics",
    "go-2nd-edition",
    "Go 2019",
    "Rust",
    "Learn Go",
    "Learn Go - Second Edition: Fast",
    "Learn Go (Draft)",
  ),
  authors: fc.constantFrom<string[]>(["A"], [], ["B"]),
  isbn: fc.constantFrom(undefined, "9780306406157", "9781835088913"),
  published: fc.constantFrom(undefined, "2019-01-01T00:00:00+00:00", "2024-05-01T00:00:00+00:00"),
});

const smallLibrary = fc
  .array(bookFields, { maxLength: 8 })
  .map((all) =>
    all.map(({ title, authors, isbn, published }, i) =>
      aBook({ id: i + 1, title, authors, identifiers: isbn ? { isbn } : {}, ...(published && { published }) }),
    ),
  );

describe("findDuplicates: the per-Book search and the in-memory grouping", () => {
  it("give the same groups for the same selection", async () => {
    await fc.assert(
      fc.asyncProperty(
        smallLibrary,
        fc.uniqueArray(fc.integer({ min: 1, max: 8 }), { minLength: 1 }),
        async (books, ids) => {
          const inMemory = await run(new SearchingServer(books), { bookIds: ids });
          const searched = await run(large(books), { bookIds: ids });
          expect(searched.groups).toEqual(inMemory.groups);
        },
      ),
      { numRuns: 60 },
    );
  });
});
