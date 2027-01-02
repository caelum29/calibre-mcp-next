// Use-case seam: reading a Book text a window at a time over a fake BookTextSource (issue #21):
// following Cursors, the cursor-free offset, and every way a Cursor or offset is refused.
import { describe, expect, it } from "vitest";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import { readBook, type ReadBookRequest } from "../../src/app/read-book.js";
import { encodeReadCursor } from "../../src/domain/reading/read-cursor.js";
import { aLibrary } from "../fakes/builders.js";
import { FakeBookTextSource } from "../fakes/fake-book-text-source.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { FakeFigureInventorySource } from "../fakes/fake-figure-inventory-source.js";

const myBooks = aLibrary({ id: "My_Books", name: "My Books" });
const work = aLibrary({ id: "Work", name: "Work" });

/** 10,000 characters: 1,000 numbered words of ten, with no sentence end to trim a window to. */
const TEN_K = Array.from({ length: 1000 }, (_, i) => `S${String(i).padStart(4, "0")} xxx `).join("");

function setup() {
  const server = new FakeContentServer({ info: { libraries: [myBooks, work], defaultLibraryId: myBooks.id } });
  const texts = new FakeBookTextSource({
    "My_Books/1": { pdf: TEN_K, epub: "An EPUB text." },
    "My_Books/2": { pdf: "Book two." },
    "Work/1": { pdf: "Work Book one." },
  });
  const read = (request: Partial<ReadBookRequest>) =>
    readBook(
      { libraries: createLibraryResolver({ server }), texts, inventories: new FakeFigureInventorySource(texts) },
      { id: 1, maxChars: 4000, ...request },
    );
  return { texts, read };
}

describe("readBook", () => {
  it("reads 10,000 characters in three windows of 4,000 by following each Cursor", async () => {
    const { read } = setup();
    const first = await read({});
    if (!first.ok) throw new Error(JSON.stringify(first.error));
    expect(first.value).toMatchObject({ libraryId: "My_Books", bookId: 1, format: "pdf", start: 0, end: 4000 });
    expect(first.value.totalChars).toBe(10_000);
    const second = await read({ cursor: first.value.nextCursor ?? "" });
    if (!second.ok) throw new Error(JSON.stringify(second.error));
    expect(second.value).toMatchObject({ start: 4000, end: 8000 });
    const third = await read({ cursor: second.value.nextCursor ?? "" });
    if (!third.ok) throw new Error(JSON.stringify(third.error));
    expect(third.value).toMatchObject({ start: 8000, end: 10_000, nextCursor: null });
    expect(first.value.text + second.value.text + third.value.text).toBe(TEN_K);
  });

  it("continues in the cursor's Library and Format when the call names neither", async () => {
    const { texts, read } = setup();
    const cursor = encodeReadCursor({ libraryId: "Work", bookId: 1, format: "pdf", textLength: 14, offset: 5 });
    const result = await read({ cursor });
    expect(result).toMatchObject({ ok: true, value: { libraryId: "Work", start: 5, text: "Book one." } });
    expect(texts.requests.at(-1)).toEqual({ libraryId: "Work", bookId: 1, format: "pdf" });
  });

  it("continues in the cursor's Format when the call repeats it blank (#390)", async () => {
    const { texts, read } = setup();
    const cursor = encodeReadCursor({ libraryId: "Work", bookId: 1, format: "pdf", textLength: 14, offset: 5 });
    expect(await read({ cursor, format: "" })).toMatchObject({ ok: true, value: { format: "pdf", text: "Book one." } });
    expect(texts.requests.at(-1)).toEqual({ libraryId: "Work", bookId: 1, format: "pdf" });
  });

  it("starts at a cursor-free offset", async () => {
    const { read } = setup();
    const result = await read({ offset: 9990 });
    expect(result).toMatchObject({
      ok: true,
      value: { start: 9990, end: 10_000, text: "S0999 xxx ", nextCursor: null },
    });
  });

  it("reads the Format asked for", async () => {
    const { read } = setup();
    expect(await read({ format: "EPUB" })).toMatchObject({
      ok: true,
      value: { format: "epub", text: "An EPUB text." },
    });
  });

  it.each<[string, Partial<ReadBookRequest>]>([
    ["another Book", { id: 2 }],
    ["another Format", { format: "epub" }],
    ["another Library", { library: "Work" }],
  ])("refuses a Cursor used with %s, never restarting at 0", async (_, change) => {
    const { read } = setup();
    const first = await read({});
    const cursor = (first.ok && first.value.nextCursor) || "";
    expect(await read({ cursor, ...change })).toEqual({
      ok: false,
      error: { code: "invalid_cursor", reason: "other_book" },
    });
  });

  it("refuses a hand-made Cursor as unreadable", async () => {
    const { read } = setup();
    expect(await read({ cursor: "garbage" })).toEqual({
      ok: false,
      error: { code: "invalid_cursor", reason: "unreadable" },
    });
  });

  it("refuses a Cursor whose Book text changed since it was issued", async () => {
    const { texts, read } = setup();
    const first = await read({});
    texts.setText({ libraryId: "My_Books", bookId: 1, format: "pdf" }, `${TEN_K} An appendix.`);
    const result = await read({ cursor: (first.ok && first.value.nextCursor) || "" });
    expect(result).toEqual({ ok: false, error: { code: "invalid_cursor", reason: "text_changed" } });
  });

  it("refuses a Cursor whose Format the Book no longer has, even when the other text is as long", async () => {
    const { read } = setup();
    // Book 2 has only a PDF; this Cursor is into an EPUB text of the PDF's length.
    const cursor = encodeReadCursor({ libraryId: "My_Books", bookId: 2, format: "epub", textLength: 9, offset: 3 });
    const result = await read({ id: 2, cursor });
    expect(result).toEqual({ ok: false, error: { code: "invalid_cursor", reason: "text_changed" } });
  });

  it("refuses a cursor and an offset together", async () => {
    const { read } = setup();
    const first = await read({});
    const result = await read({ cursor: (first.ok && first.value.nextCursor) || "", offset: 0 });
    expect(result).toMatchObject({ ok: false, error: { code: "invalid_position", reason: "cursor_and_offset" } });
  });

  it.each([10_000, 25_000, -1])("refuses offset %i outside the Book text", async (offset) => {
    const { read } = setup();
    expect(await read({ offset })).toEqual({
      ok: false,
      error: { code: "invalid_position", reason: "out_of_range", offset, totalChars: 10_000, libraryId: "My_Books" },
    });
  });

  it("passes a Book text failure on, with the Library ID it happened in", async () => {
    const { texts, read } = setup();
    const locked = { code: "file_encrypted", retryable: false, format: "pdf" } as const;
    texts.failWith(locked);
    expect(await read({})).toEqual({ ok: false, error: { ...locked, libraryId: "My_Books" } });
  });

  it("fails with book_not_found for an id the Library does not have", async () => {
    const { read } = setup();
    expect(await read({ id: 99 })).toEqual({
      ok: false,
      error: { code: "book_not_found", id: "99", libraryId: "My_Books" },
    });
  });

  it("fails with library_not_found for a Library the server does not serve", async () => {
    const { read } = setup();
    expect(await read({ library: "Nope" })).toMatchObject({ ok: false, error: { code: "library_not_found" } });
  });

  it("passes the call's signal on to the Book text, so a cancelled call stops its conversion (#151)", async () => {
    const { texts, read } = setup();
    const signal = new AbortController().signal;
    await read({ signal });
    expect(texts.requests[0]?.signal).toBe(signal);
  });
});

describe("readBook, a Cursor whose Format left the Book (#867)", () => {
  it("is refused as a changed text, not as a missing Format", async () => {
    const { read } = setup();
    const cursor = encodeReadCursor({ libraryId: "My_Books", bookId: 2, format: "epub", textLength: 9, offset: 5 });
    expect(await read({ id: 2, cursor })).toEqual({
      ok: false,
      error: { code: "invalid_cursor", reason: "text_changed" },
    });
  });
});

describe("readBook, a Cursor whose text could not be had (#867)", () => {
  it("keeps the failure's own code", async () => {
    const { texts, read } = setup();
    const first = await read({});
    const cursor = first.ok ? (first.value.nextCursor ?? "") : "";
    texts.failWith({ code: "conversion_timeout", retryable: true, format: "pdf", seconds: 60 });
    expect(await read({ cursor })).toMatchObject({ ok: false, error: { code: "conversion_timeout" } });
  });
});

// A token as calibre_read_book issued it before `until`: offset 4,000 of Book 1's PDF (#974).
const ISSUED_BEFORE_UNTIL =
  "eyJsIjoiTXlfQm9va3MiLCJiIjoxLCJmIjoicGRmIiwibiI6MTAwMDAsIm8iOjQwMDAsImMiOiI2ODY5NGUxYSIsImsiOiJjYWxpYnJlX3JlYWRfYm9vayJ9";

/** 64,400 characters: 2,800 sentences of 23. */
const SENTENCES = Array.from({ length: 2800 }, (_, i) => `Sentence ${String(i).padStart(4, "0")} is here. `).join("");

/** Two pages: the first has no section, the second a part with a chapter under it. */
const PAGED = "A lamp before it all.\n\fPart I\nThe lamp is lit.\n\f";
const PART = PAGED.indexOf("Part I");
const pdfOutline = [
  { title: "Part I", level: 1, page: 2 },
  { title: "Lamps", level: 2, page: 2 },
];

function shelf() {
  const server = new FakeContentServer({ info: { libraries: [myBooks], defaultLibraryId: myBooks.id } });
  const texts = new FakeBookTextSource({
    "My_Books/1": { pdf: SENTENCES },
    "My_Books/2": { pdf: { text: PAGED, outlineSources: { pdfOutline } } },
    "My_Books/3": { epub: "An EPUB text without chapters." },
  });
  return (request: Partial<ReadBookRequest>) =>
    readBook(
      { libraries: createLibraryResolver({ server }), texts, inventories: new FakeFigureInventorySource(texts) },
      { id: 1, ...request },
    );
}

/** The window of a call that must succeed. */
async function windowOf(read: ReturnType<typeof shelf>, request: Partial<ReadBookRequest>) {
  const result = await read(request);
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return result.value;
}

describe("the Place of a window", () => {
  it("names the section and page of a window that begins with a page break and then a heading", async () => {
    const window = await windowOf(shelf(), { id: 2, offset: PAGED.indexOf("\n\f") });
    expect(window).toMatchObject({
      start: PART - 2,
      section: { label: ["Part I", "Lamps"], start: PART, end: PAGED.length },
      pageLabel: 2,
    });
  });

  it("names the page alone before the first section", async () => {
    expect(await windowOf(shelf(), { id: 2 })).toMatchObject({ section: null, pageLabel: 1 });
  });

  it("knows neither in a Book without an Outline or pages", async () => {
    expect(await windowOf(shelf(), { id: 3 })).toMatchObject({ section: null, pageLabel: null });
  });
});

describe("readBook up to until", () => {
  it("reads a section in two windows, the second by the Cursor alone, ending exactly at until", async () => {
    const read = shelf();
    const first = await windowOf(read, { offset: 48_000, until: 61_500 });
    expect(first).toMatchObject({ start: 48_000, end: 59_983 });
    const second = await windowOf(read, { cursor: first.nextCursor ?? "" });
    expect(second).toMatchObject({ start: 59_983, end: 61_500, nextCursor: null });
    expect(first.text + second.text).toBe(SENTENCES.slice(48_000, 61_500));
  });

  it("keeps the largest window size on the Cursor it gave", async () => {
    const read = shelf();
    const first = await windowOf(read, { until: 30_000 });
    const second = await windowOf(read, { cursor: first.nextCursor ?? "" });
    expect(second.end - second.start).toBeGreaterThan(8000);
  });

  it("takes max_chars with a Cursor that holds until, and still stops there", async () => {
    const read = shelf();
    const first = await windowOf(read, { until: 13_000 });
    const second = await windowOf(read, { cursor: first.nextCursor ?? "", maxChars: 500 });
    expect(second.end - second.start).toBeLessThanOrEqual(500);
    const rest = await windowOf(read, { cursor: second.nextCursor ?? "" });
    expect(rest).toMatchObject({ end: 13_000, nextCursor: null });
  });

  it("gives a window of 8,000 characters at most with neither until nor max_chars", async () => {
    const window = await windowOf(shelf(), {});
    expect(window.end).toBeLessThanOrEqual(8000);
    expect(window.end).toBeGreaterThan(4000);
  });

  it("reads to the end of the text when until is past it", async () => {
    const window = await windowOf(shelf(), { offset: 64_000, until: 999_999 });
    expect(window).toMatchObject({ end: 64_400, nextCursor: null });
  });

  it.each<[number, number, Partial<ReadBookRequest>]>([
    [48_000, 48_000, { offset: 48_000, until: 48_000 }],
    [48_000, 100, { offset: 48_000, until: 100 }],
    [0, 0, { until: 0 }],
  ])("refuses, from offset %i, until %i", async (offset, until, request) => {
    expect(await shelf()(request)).toEqual({
      ok: false,
      error: { code: "invalid_position", reason: "until_not_after_offset", offset, until },
    });
  });
});

describe("a Cursor issued before until", () => {
  it("still reads on", async () => {
    const { read } = setup();
    expect(await read({ cursor: ISSUED_BEFORE_UNTIL })).toMatchObject({ ok: true, value: { start: 4000, end: 8000 } });
  });
});
