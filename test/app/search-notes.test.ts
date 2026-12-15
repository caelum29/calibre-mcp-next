// Use-case seam: the Notes over FakeContentServer (#181): a text search across every Category, one
// item's whole Note, an item without a Note, an item the Category lacks, the call that is not one of the
// two forms, Library choice, the 9.18 gate of one item's Note, the refusals Calibre gives a search (too
// old, no write access), the Cursor bound to its query and Library, and each Note's Books query (#395).
import { describe, expect, it } from "vitest";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import type { LibraryResolver } from "../../src/app/ports/library-resolver.js";
import { searchNotes, type SearchNotesRequest } from "../../src/app/search-notes.js";
import type { CalibreVersionInfo } from "../../src/domain/content-server/calibre-version.js";
import { ok } from "../../src/domain/kernel/result.js";
import { aCalibreVersion, aLibrary } from "../fakes/builders.js";
import { FakeContentServer, type FakeContentServerOptions, type FakeNote } from "../fakes/fake-content-server.js";

const myBooks = aLibrary({ id: "My_Books", name: "My Books" });
const work = aLibrary({ id: "Work", name: "Work" });

const AUSTEN_NOTE = "A good first author for Regency England: start with Pride and Prejudice, then Emma.";
const AUSTEN: FakeNote = { category: "authors", item: "Jane Austen", text: AUSTEN_NOTE };
const RUST: FakeNote = {
  category: "tags",
  item: "Rust",
  text: "Start with the Book. A good intro to Rust ownership, then the borrow checker chapters.",
  excerpt: "…A good intro to Rust ownership, then…",
};
const KLABNIK: FakeNote = { category: "authors", item: "Steve Klabnik", text: "Wrote the intro book on Rust." };
const DICKENS: FakeNote = { category: "authors", item: "Charles Dickens", text: "" };

/** My_Books holds the Notes above, Charles Dickens without one; Work holds none. */
const notedShelf = (over: Partial<FakeContentServerOptions> = {}) =>
  new FakeContentServer({
    info: { libraries: [myBooks, work], defaultLibraryId: myBooks.id },
    notes: { [myBooks.id]: [AUSTEN, RUST, KLABNIK, DICKENS] },
    ...over,
  });

/** The Content Server URL this server is configured with, which a refusal names. */
const settings = { serverUrl: "http://calibre.test:8080" };

const search = (server: FakeContentServer, request: Partial<SearchNotesRequest>) =>
  searchNotes({ server, libraries: createLibraryResolver({ server }), settings }, { limit: 20, ...request });

const itemsOf = (result: Awaited<ReturnType<typeof search>>) =>
  result.ok ? result.value.notes.map((n) => n.item) : result.error;

describe("searchNotes", () => {
  it("searches the Notes of every Category, each hit Calibre's excerpt naming its Category and item", async () => {
    const server = notedShelf();
    expect(await search(server, { query: "intro" })).toEqual({
      ok: true,
      value: {
        libraryId: "My_Books",
        form: { kind: "search", query: "intro" },
        total: 2,
        offset: 0,
        notes: [
          {
            category: "tags",
            item: "Rust",
            text: "…A good intro to Rust ownership, then…",
            excerpt: true,
            query: 'tags:"=Rust"',
          },
          {
            category: "authors",
            item: "Steve Klabnik",
            text: "Wrote the intro book on Rust.",
            excerpt: true,
            query: 'authors:"=Steve Klabnik"',
          },
        ],
        nextCursor: null,
      },
    });
    expect(server.noteCalls).toEqual([{ libraryId: "My_Books", query: "intro" }]);
  });

  it("gives one item's whole Note, the item matched in any case", async () => {
    const result = await search(notedShelf(), { category: "authors", item: "jane austen" });
    expect(result).toEqual({
      ok: true,
      value: {
        libraryId: "My_Books",
        form: { kind: "item", ref: { category: "authors", item: "jane austen" } },
        total: 1,
        offset: 0,
        notes: [
          {
            category: "authors",
            item: "jane austen",
            text: AUSTEN_NOTE,
            excerpt: false,
            query: 'authors:"=jane austen"',
          },
        ],
        nextCursor: null,
      },
    });
  });

  it("answers an item without a Note with no Note, not a failure", async () => {
    const result = await search(notedShelf(), { category: "authors", item: "Charles Dickens" });
    expect(result).toMatchObject({
      ok: true,
      value: { form: { kind: "item", ref: { category: "authors", item: "Charles Dickens" } }, total: 0, notes: [] },
    });
  });

  it("fails with category_item_not_found for an item the Category does not have", async () => {
    expect(await search(notedShelf(), { category: "authors", item: "Nobody" })).toEqual({
      ok: false,
      error: { code: "category_item_not_found", category: "authors", item: "Nobody", libraryId: "My_Books" },
    });
  });

  it("refuses a Category that takes no Notes as invalid_input, naming it", async () => {
    expect(await search(notedShelf(), { category: "rating", item: "5" })).toEqual({
      ok: false,
      error: { code: "invalid_input", reason: "no_notes_in_category", category: "rating", libraryId: "My_Books" },
    });
  });

  it.each<[string, Partial<SearchNotesRequest>]>([
    ["neither form", {}],
    ["a query of blanks", { query: "  " }],
    ["a category without an item", { category: "authors" }],
    ["an item without a category", { item: "Jane Austen" }],
    ["both forms", { query: "intro", category: "authors", item: "Jane Austen" }],
    ["a query and a category", { query: "intro", category: "authors" }],
  ])("refuses %s as invalid_input before asking Calibre", async (_name, request) => {
    const server = notedShelf();
    expect(await search(server, request)).toEqual({ ok: false, error: { code: "invalid_input", reason: "one_form" } });
    expect(server.noteCalls).toEqual([]);
  });

  it("searches the Library named by its display name", async () => {
    const result = await search(notedShelf(), { query: "intro", library: "Work" });
    expect(result).toMatchObject({ ok: true, value: { libraryId: "Work", total: 0, notes: [] } });
  });

  it("fails with library_not_found for a Library the Content Server does not serve", async () => {
    const result = await search(notedShelf(), { category: "authors", item: "Jane Austen", library: "Nope" });
    expect(result).toMatchObject({ ok: false, error: { code: "library_not_found" } });
  });
});

describe("searchNotes without write access, and on older Calibres", () => {
  const refused: Partial<FakeContentServerOptions> = {
    writeAccess: { access: "refused", reason: "Anonymous users are not allowed to make changes" },
  };

  it("gives one item's Note where Calibre refuses writes", async () => {
    const result = await search(notedShelf(refused), { category: "authors", item: "Jane Austen" });
    expect(result).toMatchObject({ ok: true, value: { total: 1, notes: [{ text: AUSTEN_NOTE }] } });
  });

  it("hands on write_access_denied for a search where Calibre refuses writes, naming the Library", async () => {
    expect(await search(notedShelf(refused), { query: "intro" })).toMatchObject({
      ok: false,
      error: {
        code: "write_access_denied",
        reason: "Anonymous users are not allowed to make changes",
        libraryId: "My_Books",
      },
    });
  });

  it("hands on calibre_too_old from a Calibre without the notes command, naming the Library", async () => {
    const server = notedShelf();
    server.failNotesWith({ code: "calibre_too_old", retryable: false, url: "http://x", needed: "9.18" });
    expect(await search(server, { query: "intro" })).toEqual({
      ok: false,
      error: { code: "calibre_too_old", retryable: false, url: "http://x", needed: "9.18", libraryId: "My_Books" },
    });
  });

  it("refuses one item's Note on a Calibre older than 9.18 as the notes command does, before asking for it", async () => {
    const server = notedShelf({ info: { libraries: [myBooks], calibreVersion: aCalibreVersion("9.17.0") } });
    expect(await search(server, { category: "authors", item: "Jane Austen", library: "My_Books" })).toEqual({
      ok: false,
      error: {
        code: "calibre_too_old",
        retryable: false,
        url: "http://calibre.test:8080",
        needed: "9.18",
        libraryId: "My_Books",
      },
    });
    expect(server.noteCalls).toEqual([]);
  });

  it.each<[string, CalibreVersionInfo]>([
    ["9.18", aCalibreVersion("9.18")],
    ["an unknown version", "unknown"],
  ])("asks for one item's Note on %s", async (_name, calibreVersion) => {
    const server = notedShelf({ info: { libraries: [myBooks], defaultLibraryId: myBooks.id, calibreVersion } });
    expect(itemsOf(await search(server, { category: "authors", item: "Jane Austen" }))).toEqual(["Jane Austen"]);
  });
});

describe("searchNotes pages", () => {
  it("gives only the total for limit 0, with no Notes and no cursor, also on a cursor continuation", async () => {
    const server = notedShelf();
    expect(await search(server, { query: "intro", limit: 0 })).toMatchObject({
      ok: true,
      value: { total: 2, offset: 0, notes: [], nextCursor: null },
    });
    const first = await search(server, { query: "intro", limit: 1 });
    const cursor = first.ok ? (first.value.nextCursor ?? "") : "";
    expect(await search(server, { limit: 0, cursor })).toMatchObject({
      ok: true,
      value: { total: 2, offset: 1, notes: [], nextCursor: null },
    });
  });

  it("gives a page of `limit` with the total and a cursor, and the cursor alone gives the rest", async () => {
    const server = notedShelf();
    const first = await search(server, { query: "intro", limit: 1 });
    if (!first.ok) throw new Error(JSON.stringify(first.error));
    expect(first.value).toMatchObject({ total: 2, offset: 0, notes: [{ item: "Rust" }] });
    expect(first.value.nextCursor).toEqual(expect.any(String));

    const second = await search(server, { cursor: first.value.nextCursor ?? "" });
    expect(second).toMatchObject({
      ok: true,
      value: { libraryId: "My_Books", form: { kind: "search", query: "intro" }, total: 2, offset: 1, nextCursor: null },
    });
    expect(itemsOf(second)).toEqual(["Steve Klabnik"]);
  });

  it("continues with the same query and Library repeated", async () => {
    const server = notedShelf();
    const first = await search(server, { query: "intro", limit: 1, library: "My Books" });
    const cursor = first.ok ? (first.value.nextCursor ?? "") : "";
    expect(itemsOf(await search(server, { query: "intro", limit: 1, library: "My_Books", cursor }))).toEqual([
      "Steve Klabnik",
    ]);
  });

  it.each<[string, Partial<SearchNotesRequest>]>([
    ["another query", { query: "regency" }],
    ["another Library", { library: "Work" }],
    ["a category and an item", { category: "authors", item: "Jane Austen" }],
  ])("refuses the cursor as other_search with %s", async (_name, other) => {
    const server = notedShelf();
    const first = await search(server, { query: "intro", limit: 1 });
    const cursor = first.ok ? (first.value.nextCursor ?? "") : "";
    expect(await search(server, { ...other, cursor })).toEqual({
      ok: false,
      error: { code: "invalid_cursor", reason: "other_search" },
    });
  });

  it.each([
    ["a token this server did not issue", "not-a-cursor"],
    // calibre_search_annotations' cursor for Book 8: same encoding, another kind
    [
      "an Annotation cursor",
      "eyJ2IjoxLCJrIjoiYW5ub3RhdGlvbnMiLCJsIjoiTXlfQm9va3MiLCJxIjpudWxsLCJiIjo4LCJ0IjpudWxsLCJvIjoxfQ",
    ],
  ])("refuses %s as unreadable", async (_name, cursor) => {
    expect(await search(notedShelf(), { cursor })).toEqual({
      ok: false,
      error: { code: "invalid_cursor", reason: "unreadable" },
    });
  });
});

const queriesOf = (result: Awaited<ReturnType<typeof search>>) =>
  result.ok ? result.value.notes.map((n) => n.query) : result.error;

describe("each Note's Books query (#395)", () => {
  it("gives every search hit the calibre_find_books query of its item", async () => {
    const tagged: FakeNote = { category: "tags", item: ".net", text: "The intro shelf for C#." };
    const server = notedShelf({ notes: { [myBooks.id]: [RUST, tagged] } });
    expect(queriesOf(await search(server, { query: "intro" }))).toEqual(['tags:"=Rust"', String.raw`tags:"~^\\.net$"`]);
  });

  it("gives one item's Note the query of the item as asked", async () => {
    expect(queriesOf(await search(notedShelf(), { category: "authors", item: "Jane Austen" }))).toEqual([
      'authors:"=Jane Austen"',
    ]);
  });
});

describe("searchNotes edges (#181 survivors)", () => {
  it("refuses a query with an item but no category as invalid_input", async () => {
    expect(await search(notedShelf(), { query: "intro", item: "Jane Austen" })).toEqual({
      ok: false,
      error: { code: "invalid_input", reason: "one_form" },
    });
  });

  it("refuses a cursor with an item but no category as other_search", async () => {
    const server = notedShelf();
    const first = await search(server, { query: "intro", limit: 1 });
    const cursor = first.ok ? (first.value.nextCursor ?? "") : "";
    expect(await search(server, { item: "Jane Austen", cursor })).toEqual({
      ok: false,
      error: { code: "invalid_cursor", reason: "other_search" },
    });
  });

  /** A LibraryResolver that always means My_Books, so only the use-case's own calls reach the server. */
  const myBooksOnly: LibraryResolver = { resolve: () => Promise.resolve(ok("My_Books")) };

  it("hands on a library info failure while checking the version, naming the Library", async () => {
    const server = notedShelf();
    server.failWith({ code: "unreachable", retryable: true, url: "http://x" });
    const result = await searchNotes(
      { server, libraries: myBooksOnly, settings },
      { category: "authors", item: "Jane Austen", limit: 20 },
    );
    expect(result).toEqual({
      ok: false,
      error: { code: "unreachable", retryable: true, url: "http://x", libraryId: "My_Books" },
    });
  });

  it("hands on a failure of one item's Note, naming the Library", async () => {
    const server = notedShelf();
    server.failNoteWith({ code: "timeout", retryable: true, url: "http://x", attempts: 3 });
    expect(await search(server, { category: "authors", item: "Jane Austen" })).toEqual({
      ok: false,
      error: { code: "timeout", retryable: true, url: "http://x", attempts: 3, libraryId: "My_Books" },
    });
  });
});
