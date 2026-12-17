// Use-case seam (#32): set the Fields of one Book over FakeContentServer, the diff of only the
// Fields that changed, the re-read after a write with no answer (ADR-0027), and the Library a
// write must name (ADR-0026). Examples from the ticket and the Old server's #342, #413, #423, #563.
import { describe, expect, it } from "vitest";
import { createCategoryItems } from "../../src/app/category-items.js";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import { updateBook, type UpdateBookRequest } from "../../src/app/update-book.js";
import type { Book } from "../../src/domain/book/book.js";
import type { ContentServerError } from "../../src/domain/content-server/content-server-error.js";
import { err, ok } from "../../src/domain/kernel/result.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";

const testLibrary = aLibrary({ id: "test-library", name: "test-library" });
const work = aLibrary({ id: "Work", name: "Work" });
const url = "http://localhost:8080";
const dropped: ContentServerError = { code: "write_unconfirmed", retryable: false, url };

const book7 = () =>
  aBook({
    id: 7,
    title: "A Christmas Carol",
    authors: ["Charles Dickens"],
    tags: ["Fiction"],
    identifiers: { isbn: "X", url: "U" },
    customFields: [
      { key: "#shelf", name: "Shelf", datatype: "text", value: "Desk" },
      { key: "#notes", name: "Notes", datatype: "comments", value: "<p>long</p>" },
    ],
  });

/** test-library holding Book 7, plus Work when `two` is set. */
function shelf(two = false, books: Book[] = [book7()]): FakeContentServer {
  const libraries = two ? [testLibrary, work] : [testLibrary];
  return new FakeContentServer({
    info: { libraries, defaultLibraryId: testLibrary.id },
    books: { [testLibrary.id]: books, [work.id]: [] },
  });
}

/** A fake whose first Book read answers and every later one fails, as Calibre going away does. */
class ReadOnceThenFail extends FakeContentServer {
  #reads = 0;

  override book(libraryId: string, id: number) {
    this.#reads += 1;
    return this.#reads === 1 ? super.book(libraryId, id) : Promise.resolve(err(dropped));
  }
}

/** A fake whose first Book read finds the Book and every later one finds none, as a delete in the GUI. */
class ReadOnceThenGone extends FakeContentServer {
  #reads = 0;

  override book(libraryId: string, id: number) {
    this.#reads += 1;
    return this.#reads === 1 ? super.book(libraryId, id) : Promise.resolve(ok(undefined));
  }
}

/** The use-case's ports over one fake, which is the write port too, with the real LibraryResolver and CategoryItems. */
const over = (server: FakeContentServer) => ({
  server,
  writes: server,
  libraries: createLibraryResolver({ server }),
  items: createCategoryItems({ server }),
});

const update = (server: FakeContentServer, request: Partial<UpdateBookRequest>) =>
  updateBook(over(server), { id: 7, library: testLibrary.id, fields: {}, ...request });

async function stored(server: FakeContentServer, id = 7): Promise<Book | undefined> {
  const read = await server.book(testLibrary.id, id);
  return read.ok ? read.value : undefined;
}

describe("updateBook", () => {
  it("merges identifiers by scheme and lists only identifiers in the diff (#563, #202)", async () => {
    const server = shelf();
    const result = await update(server, { fields: { identifiers: { isbn: "Y" } } });
    expect(result).toEqual({
      ok: true,
      value: {
        libraryId: "test-library",
        bookId: 7,
        title: "A Christmas Carol",
        changed: [{ field: "identifiers", before: { isbn: "X", url: "U" }, after: { isbn: "Y", url: "U" } }],
        confirmedByReRead: false,
      },
    });
    expect((await stored(server))?.identifiers).toEqual({ isbn: "Y", url: "U" });
  });

  it("writes a bare-year pubdate as the first of January (#423, #495)", async () => {
    const server = shelf();
    await update(server, { fields: { pubdate: "2020" } });
    expect(server.writes.map((w) => w.changes)).toEqual([{ pubdate: "2020-01-01" }]);
    expect((await stored(server))?.published).toBe("2020-01-01T00:00:00+00:00");
  });

  it("sets tags, languages and a custom column in one call, each replaced whole", async () => {
    const server = shelf();
    const result = await update(server, {
      fields: { tags: ["Classic"], languages: ["eng", "ukr"], customFields: { "#shelf": "Attic" } },
    });
    expect(result.ok && result.value.changed).toEqual([
      { field: "tags", before: ["Fiction"], after: ["Classic"] },
      { field: "languages", before: ["eng"], after: ["eng", "ukr"] },
      { field: "#shelf", before: "Desk", after: "Attic" },
    ]);
  });

  it("lists no Field when each already held the value asked for, and still writes", async () => {
    const server = shelf();
    const result = await update(server, { fields: { title: "A Christmas Carol", authors: ["Charles Dickens"] } });
    expect(result.ok && result.value.changed).toEqual([]);
    expect(server.writes).toHaveLength(1);
  });

  it("reports a write whose answer was lost as done when one read shows it (#342, #413)", async () => {
    const server = shelf();
    server.failNext("setFields", dropped, { afterApplying: true });
    const result = await update(server, { fields: { tags: ["Classic"] } });
    expect(result).toMatchObject({
      ok: true,
      value: { changed: [{ field: "tags", before: ["Fiction"], after: ["Classic"] }], confirmedByReRead: true },
    });
  });

  it("keeps a write whose answer was lost unconfirmed when the read shows the old value", async () => {
    const server = shelf();
    server.failNext("setFields", dropped);
    const result = await update(server, { fields: { tags: ["Classic"] } });
    expect(result).toEqual({ ok: false, error: { ...dropped, libraryId: "test-library" } });
    expect(server.writes).toHaveLength(1);
  });

  it("passes a refused write on with its Library, sent once", async () => {
    const server = shelf();
    const refused: ContentServerError = {
      code: "write_access_denied",
      retryable: false,
      url,
      reason: "read-only user",
    };
    server.failNext("setFields", refused);
    const result = await update(server, { fields: { tags: ["Classic"] } });
    expect(result).toEqual({ ok: false, error: { ...refused, libraryId: "test-library" } });
  });

  it("answers an unknown Book id with book_not_found and sends no write (#251)", async () => {
    const server = shelf();
    const result = await update(server, { id: 9999, fields: { tags: ["Classic"] } });
    expect(result).toEqual({ ok: false, error: { code: "book_not_found", id: "9999", libraryId: "test-library" } });
    expect(server.writes).toEqual([]);
  });

  it("refuses a write that names no Library while two are served, before any write (ADR-0026)", async () => {
    const server = shelf(true);
    const result = await update(server, { library: undefined, fields: { tags: ["Classic"] } });
    expect(result).toEqual({
      ok: false,
      error: {
        code: "library_not_found",
        reason: "write_needs_library",
        libraryId: null,
        known: ["test-library", "Work"],
      },
    });
    expect(server.writes).toEqual([]);
  });

  it("writes to the one Library served when the call names none", async () => {
    const server = shelf();
    const result = await update(server, { library: undefined, fields: { tags: ["Classic"] } });
    expect(result.ok && result.value.libraryId).toBe("test-library");
    expect(server.writes.map((w) => w.libraryId)).toEqual(["test-library"]);
  });

  it("refuses a call that sets no Field, before any write", async () => {
    const server = shelf();
    const result = await update(server, { fields: {} });
    expect(result).toMatchObject({ ok: false, error: { code: "invalid_input", reason: "no_fields" } });
    expect(server.writes).toEqual([]);
  });

  it("refuses a custom column the Book lacks, naming the ones it may set, a long-text one too", async () => {
    const server = shelf();
    const result = await update(server, { fields: { customFields: { "#genre": "x", "#notes": "y" } } });
    expect(result).toEqual({
      ok: false,
      error: {
        code: "invalid_input",
        reason: "unknown_custom_field",
        unknown: ["#genre"],
        known: ["#shelf", "#notes"],
        libraryId: "test-library",
      },
    });
    expect(server.writes).toEqual([]);
  });
  it("fails as the Book read failed, in its Library, and sends no write", async () => {
    const server = shelf();
    const slow: ContentServerError = { code: "timeout", retryable: true, url, attempts: 3 };
    server.failBookWith(slow);
    const result = await update(server, { fields: { tags: ["Classic"] } });
    expect(result).toEqual({ ok: false, error: { ...slow, libraryId: "test-library" } });
    expect(server.writes).toEqual([]);
  });

  it("keeps a refused write refused when the Book already held the values asked for", async () => {
    const server = shelf();
    const refused: ContentServerError = {
      code: "write_access_denied",
      retryable: false,
      url,
      reason: "read-only user",
    };
    server.failNext("setFields", refused);
    const result = await update(server, { fields: { tags: ["Fiction"] } });
    expect(result).toMatchObject({ ok: false, error: { code: "write_access_denied" } });
  });

  it("keeps a write whose answer was lost unconfirmed when the read fails too", async () => {
    const server = new ReadOnceThenFail({
      info: { libraries: [testLibrary], defaultLibraryId: testLibrary.id },
      books: { [testLibrary.id]: [book7()] },
    });
    server.failNext("setFields", dropped, { afterApplying: true });
    const result = await update(server, { fields: { tags: ["Classic"] } });
    expect(result).toEqual({ ok: false, error: { ...dropped, libraryId: "test-library" } });
  });

  it("names the Book by the title the write stored", async () => {
    const result = await update(shelf(), { fields: { title: "A Christmas Carol in Prose" } });
    expect(result.ok && result.value.title).toBe("A Christmas Carol in Prose");
  });

  it("keeps a write whose answer was lost unconfirmed when the Book is gone from the read", async () => {
    const server = new ReadOnceThenGone({
      info: { libraries: [testLibrary], defaultLibraryId: testLibrary.id },
      books: { [testLibrary.id]: [book7()] },
    });
    server.failNext("setFields", dropped, { afterApplying: true });
    const result = await update(server, { fields: { tags: ["Classic"] } });
    expect(result).toEqual({ ok: false, error: { ...dropped, libraryId: "test-library" } });
  });

  it("keeps the title it read when the answer has none, and shows a Field left out of the answer as null", async () => {
    const server = shelf(false, [aBook({ id: 7, title: "Before", publisher: "P" })]);
    const writes = { setFields: () => Promise.resolve(ok({})) };
    const result = await updateBook(
      { ...over(server), writes },
      { id: 7, library: testLibrary.id, fields: { publisher: "" } },
    );
    expect(result).toEqual({
      ok: true,
      value: {
        libraryId: "test-library",
        bookId: 7,
        title: "Before",
        changed: [{ field: "publisher", before: "P", after: null }],
        confirmedByReRead: false,
      },
    });
  });
});

// #232, ADR-0033: an isbn this server writes is a bare ISBN-13; a checksum-invalid one goes as given.
describe("updateBook writing an isbn (#232)", () => {
  it("writes an ISBN-10 as its ISBN-13 and shows the ISBN-13 stored", async () => {
    const server = shelf();
    const result = await update(server, { fields: { identifiers: { isbn: "0-306-40615-2" } } });
    expect([result.ok && result.value.changed, server.writes.map((w) => w.changes)]).toEqual([
      [{ field: "identifiers", before: { isbn: "X", url: "U" }, after: { isbn: "9780306406157", url: "U" } }],
      [{ identifiers: { isbn: "9780306406157", url: "U" } }],
    ]);
  });

  it("writes an ISBN-10 as its ISBN-13 under an upper-case scheme name too", async () => {
    const server = shelf();
    await update(server, { fields: { identifiers: { ISBN: "0-306-40615-2" } } });
    expect(server.writes.map((w) => w.changes)).toEqual([{ identifiers: { isbn: "9780306406157", url: "U" } }]);
  });

  it("writes a checksum-invalid isbn exactly as given", async () => {
    const server = shelf();
    await update(server, { fields: { identifiers: { isbn: "0-306-40615-3" } } });
    expect(server.writes.map((w) => w.changes)).toEqual([{ identifiers: { isbn: "0-306-40615-3", url: "U" } }]);
  });

  // An Amazon ASIN of a printed book is its ISBN-10: only the isbn scheme follows ADR-0033.
  it("writes an ISBN-10 under another scheme exactly as given", async () => {
    const server = shelf();
    await update(server, { fields: { identifiers: { amazon: "0306406152" } } });
    expect(server.writes.map((w) => w.changes)).toEqual([
      { identifiers: { isbn: "X", url: "U", amazon: "0306406152" } },
    ]);
  });

  it("confirms a write whose answer was lost by reading back the ISBN-13 it sent", async () => {
    const server = shelf();
    server.failNext("setFields", dropped, { afterApplying: true });
    const result = await update(server, { fields: { identifiers: { isbn: "0-306-40615-2" } } });
    expect(result).toMatchObject({
      ok: true,
      value: {
        changed: [{ field: "identifiers", after: { isbn: "9780306406157", url: "U" } }],
        confirmedByReRead: true,
      },
    });
  });
});

describe("updateBook with languages by name (#283)", () => {
  it("writes Ukrainian as ukr and confirms a write whose answer was lost by the re-read", async () => {
    const server = shelf();
    server.failNext("setFields", dropped, { afterApplying: true });
    const result = await update(server, { fields: { languages: ["Ukrainian"] } });
    expect([server.writes.map((w) => w.changes), result]).toMatchObject([
      [{ languages: ["ukr"] }],
      {
        ok: true,
        value: { changed: [{ field: "languages", before: ["eng"], after: ["ukr"] }], confirmedByReRead: true },
      },
    ]);
  });

  it("refuses an entry Calibre would drop before any Content Server call, which would all fail", async () => {
    const server = shelf();
    server.failWith({ code: "unreachable", retryable: true, url });
    const result = await update(server, { fields: { languages: ["Engish"] } });
    expect([result.ok || result.error.code, server.writes]).toEqual(["invalid_input", []]);
  });
});
