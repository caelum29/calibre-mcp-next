// Use-case seam: reading a Book text a window at a time over a fake BookTextSource (issue #21):
// following Cursors, the cursor-free offset, and every way a Cursor or offset is refused.
import { describe, expect, it } from "vitest";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import { readBook, type ReadBookRequest } from "../../src/app/read-book.js";
import { encodeReadCursor } from "../../src/domain/reading/read-cursor.js";
import { aLibrary } from "../fakes/builders.js";
import { FakeBookTextSource } from "../fakes/fake-book-text-source.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";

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
    readBook({ libraries: createLibraryResolver({ server }), texts }, { id: 1, maxChars: 4000, ...request });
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
