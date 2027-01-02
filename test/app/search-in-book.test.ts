// Use-case seam: Passages of one Book text over the fake text source (#23), and reading on from
// a Passage's offset through the calibre_read_book use-case.
import { describe, expect, it } from "vitest";
import { createVmRegexScanner } from "../../src/adapters/matching/vm-regex-scanner.js";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import { readBook } from "../../src/app/read-book.js";
import { searchInBook, type SearchInBookRequest } from "../../src/app/search-in-book.js";
import { aLibrary } from "../fakes/builders.js";
import { FakeBookTextSource } from "../fakes/fake-book-text-source.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { FakeFigureInventorySource } from "../fakes/fake-figure-inventory-source.js";

const myBooks = aLibrary({ id: "My_Books", name: "My Books" });
const TEXT = "…the event store keeps every event. Event sourcing is a way to persist state as events.";

function setup() {
  const server = new FakeContentServer({ info: { libraries: [myBooks], defaultLibraryId: myBooks.id } });
  const texts = new FakeBookTextSource({ "My_Books/1": { epub: TEXT }, "My_Books/2": { pdf: "a".repeat(50_000) } });
  const ports = { libraries: createLibraryResolver({ server }), texts, scanner: createVmRegexScanner() };
  const search = (request: Partial<SearchInBookRequest>) =>
    searchInBook(ports, { id: 1, query: "event sourcing", mode: "literal", limit: 10, ...request });
  return { server, texts, search };
}

describe("searchInBook", () => {
  it("gives one Passage at the offset of the phrase, and reading from it starts there", async () => {
    const { server, texts, search } = setup();
    const result = await search({});
    expect(result).toEqual({
      ok: true,
      value: {
        libraryId: "My_Books",
        bookId: 1,
        format: "epub",
        query: "event sourcing",
        mode: "literal",
        total: 1,
        totalCapped: false,
        totalChars: TEXT.length,
        first: 1,
        passages: [{ offset: TEXT.indexOf("Event sourcing"), excerpt: TEXT, section: null, pageLabel: null }],
        nextCursor: null,
        hint: null,
      },
    });
    const offset = result.ok ? (result.value.passages[0]?.offset ?? -1) : -1;
    const window = await readBook(
      { libraries: createLibraryResolver({ server }), texts, inventories: new FakeFigureInventorySource(texts) },
      { id: 1, offset, maxChars: 500 },
    );
    expect(window.ok && window.value.text.startsWith("Event sourcing")).toBe(true);
  });

  it("gives a Passage for a phrase a line wrap breaks, with the whole phrase in its excerpt", async () => {
    const { texts, search } = setup();
    const wrapped = "Admittedly theatrical, the\nhero and heroine are insipid.";
    texts.setText({ libraryId: "My_Books", bookId: 3, format: "pdf" }, wrapped);
    const result = await search({ id: 3, query: "theatrical, the hero and heroine" });
    expect(result.ok && result.value.passages).toEqual([
      {
        offset: 11,
        excerpt: "Admittedly theatrical, the hero and heroine are insipid.",
        section: null,
        pageLabel: null,
      },
    ]);
  });

  it("finds a phrase copied from an excerpt, where each line wrap shows as one space", async () => {
    const { texts, search } = setup();
    const body = "Admittedly theatrical, the\nhero and heroine are\ninsipid.";
    const long = `${"Preface. ".repeat(20)}${body}${" The end.".repeat(40)}`;
    texts.setText({ libraryId: "My_Books", bookId: 3, format: "pdf" }, long);
    const first = await search({ id: 3, query: "theatrical" });
    const excerpt = first.ok ? (first.value.passages[0]?.excerpt ?? "") : "";
    const copied = excerpt.slice(excerpt.indexOf("the hero"), excerpt.indexOf("insipid"));
    const again = await search({ id: 3, query: copied });
    expect(again.ok && again.value.passages.map((p) => p.offset)).toEqual([long.indexOf("the\nhero")]);
  });

  it("answers no match with 0 Passages and a hint, not a failure", async () => {
    const { search } = setup();
    const result = await search({ query: "kafka streams" });
    expect(result).toMatchObject({ ok: true, value: { total: 0, passages: [] } });
    expect(result.ok && result.value.hint).toMatch(/fewer words.*calibre_search_full_text/);
  });

  it("finds the words close together in keyword mode", async () => {
    const { search } = setup();
    const result = await search({ query: "persist events", mode: "keyword" });
    expect(result.ok && result.value.passages.map((p) => p.offset)).toEqual([TEXT.indexOf("persist")]);
  });

  it("finds a regex's matches through the scanner", async () => {
    const { search } = setup();
    const result = await search({ query: String.raw`event\w*\.`, mode: "regex" });
    expect(result.ok && result.value.passages.map((p) => p.offset)).toEqual([29, 80]);
  });

  it.each([
    { mode: "regex", query: String.raw`Title[\s\S]*` },
    { mode: "literal", query: `Title${"b".repeat(1000)}` },
  ] as const)("cuts the excerpt of a long $mode match, at the match's offset (#864)", async ({ mode, query }) => {
    const { texts, search } = setup();
    const text = `Preface. Title${"b".repeat(20_000)}`;
    texts.setText({ libraryId: "My_Books", bookId: 5, format: "epub" }, text);
    const result = await search({ id: 5, query, mode });
    expect(result.ok && result.value.passages).toEqual([
      { offset: 9, excerpt: `Preface. Title${"b".repeat(335)}…`, section: null, pageLabel: null },
    ]);
  });

  it("finds a whole Cyrillic word in regex mode, not a longer one (#863)", async () => {
    const { texts, search } = setup();
    const text = "Табачок лежал рядом, а табак кончился.";
    texts.setText({ libraryId: "My_Books", bookId: 5, format: "epub" }, text);
    const result = await search({ id: 5, query: String.raw`\bтабак\b`, mode: "regex" });
    expect(result).toMatchObject({ ok: true, value: { query: String.raw`\bтабак\b`, total: 1 } });
    expect(result.ok && result.value.passages.map((p) => p.offset)).toEqual([23]);
  });

  it("gives the first `limit` Passages with the total", async () => {
    const { search } = setup();
    const result = await search({ query: "event", limit: 2 });
    expect(result.ok && result.value.total).toBe(4);
    expect(result.ok && result.value.passages.map((p) => p.offset)).toEqual([5, 29]);
  });

  it("refuses (a+)+$ on 50,000 characters at once, well under a second", async () => {
    const { search } = setup();
    const started = Date.now();
    const result = await search({ id: 2, query: "(a+)+$", mode: "regex" });
    expect(result).toMatchObject({ ok: false, error: { code: "invalid_pattern", pattern: "(a+)+$" } });
    expect(Date.now() - started).toBeLessThan(500);
  });

  it("stops a regex the guard lets through when it runs past the scanner's time limit", async () => {
    const { server, texts } = setup();
    texts.setText({ libraryId: "My_Books", bookId: 3, format: "txt" }, ".".repeat(20_000));
    const ports = { libraries: createLibraryResolver({ server }), texts, scanner: createVmRegexScanner(50) };
    const started = Date.now();
    const result = await searchInBook(ports, { id: 3, query: ".*.*.*x", mode: "regex", limit: 10 });
    expect(result).toEqual({
      ok: false,
      error: { code: "pattern_timeout", pattern: ".*.*.*x", seconds: 0.05, libraryId: "My_Books" },
    });
    expect(Date.now() - started).toBeLessThan(900);
  });

  it("quotes a regex that ran past the time limit as the user wrote it (#863)", async () => {
    const { server, texts } = setup();
    texts.setText({ libraryId: "My_Books", bookId: 3, format: "txt" }, "ї".repeat(20_000));
    const ports = { libraries: createLibraryResolver({ server }), texts, scanner: createVmRegexScanner(50) };
    const query = String.raw`(?i)\w*\w*\w*/`;
    expect(await searchInBook(ports, { id: 3, query, mode: "regex", limit: 10 })).toEqual({
      ok: false,
      error: { code: "pattern_timeout", pattern: query, seconds: 0.05, libraryId: "My_Books" },
    });
  });

  it("refuses a keyword query with no words", async () => {
    const { search } = setup();
    expect(await search({ query: "  ", mode: "keyword" })).toMatchObject({
      ok: false,
      error: { code: "invalid_pattern" },
    });
  });

  it("refuses a literal query with no words, saying why, in the Library it searched", async () => {
    const { search } = setup();
    expect(await search({ query: " \n " })).toEqual({
      ok: false,
      error: { code: "invalid_pattern", pattern: " \n ", reason: "it has no words", libraryId: "My_Books" },
    });
  });

  it("passes a Book text failure on, with the Library ID it happened in", async () => {
    const { texts, search } = setup();
    texts.failWith({ code: "file_encrypted", retryable: false, format: "pdf" });
    expect(await search({})).toEqual({
      ok: false,
      error: { code: "file_encrypted", retryable: false, format: "pdf", libraryId: "My_Books" },
    });
  });

  it("passes the call's signal on to the Book text, so a cancelled call stops its conversion (#151)", async () => {
    const { texts, search } = setup();
    const signal = new AbortController().signal;
    await search({ signal });
    expect(texts.requests[0]?.signal).toBe(signal);
  });
});

describe("searchInBook, a Cursor whose Format left the Book (#867)", () => {
  it("is refused as a changed text, not as a missing Format", async () => {
    const { search } = setup();
    const first = await search({ id: 2, query: "a", limit: 1 });
    const cursor = first.ok ? (first.value.nextCursor ?? "") : "";
    // the same Cursor, on a shelf where Book 2 has only an EPUB now
    const server = new FakeContentServer({ info: { libraries: [myBooks], defaultLibraryId: myBooks.id } });
    const texts = new FakeBookTextSource({ "My_Books/2": { epub: "a" } });
    const ports = { libraries: createLibraryResolver({ server }), texts, scanner: createVmRegexScanner() };
    expect(await searchInBook(ports, { id: 2, query: "a", limit: 1, cursor })).toEqual({
      ok: false,
      error: { code: "invalid_cursor", reason: "text_changed" },
    });
  });
});

describe("searchInBook, a Format the Book has (#867)", () => {
  it("gives page 2 by Cursor when the call repeats the Format", async () => {
    const { search } = setup();
    const first = await search({ query: "event", format: "EPUB", limit: 1 });
    const cursor = first.ok ? (first.value.nextCursor ?? "") : "";
    expect(await search({ query: "event", format: "EPUB", limit: 1, cursor })).toMatchObject({
      ok: true,
      value: { format: "epub", first: 2 },
    });
  });
});

describe("searchInBook, a Cursor whose text could not be had (#867)", () => {
  it("keeps the failure's own code", async () => {
    const { texts, search } = setup();
    const first = await search({ query: "event", limit: 1 });
    const cursor = first.ok ? (first.value.nextCursor ?? "") : "";
    texts.failWith({ code: "conversion_timeout", retryable: true, format: "epub", seconds: 60 });
    expect(await search({ query: "event", limit: 1, cursor })).toMatchObject({
      ok: false,
      error: { code: "conversion_timeout" },
    });
  });
});
