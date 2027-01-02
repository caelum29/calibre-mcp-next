// What the mutation run of #460 showed the first tests left open: the extractor failures that are
// findings and the ones that fail the call, a PDF too short to have a text layer, a blank stored ISBN,
// and where a failed download or a missing Library is reported.
import { describe, expect, it } from "vitest";
import { findIsbn } from "../../src/app/find-isbn.js";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import type { Book } from "../../src/domain/book/book.js";
import { err } from "../../src/domain/kernel/result.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer, formatFileKey } from "../fakes/fake-content-server.js";
import { FakeTextExtractor } from "../fakes/fake-text-extractor.js";
import { ManualClock } from "../fakes/manual-clock.js";

const myBooks = aLibrary({ id: "My_Books", name: "My Books" });
const ISBN = "9780306406157";

function world(text: string, over: Partial<Book> = {}, extractor = new FakeTextExtractor()) {
  const book = aBook({ id: 7, formats: ["EPUB"], ...over });
  const server = new FakeContentServer({
    info: { libraries: [myBooks], defaultLibraryId: myBooks.id },
    books: { [myBooks.id]: [book] },
    files: {
      [formatFileKey(myBooks.id, 7, "epub")]: new TextEncoder().encode(text),
      [formatFileKey(myBooks.id, 7, "pdf")]: new TextEncoder().encode(text),
    },
  });
  const ports = {
    server,
    clock: new ManualClock(),
    libraries: createLibraryResolver({ server }),
    extractor,
    settings: { writeEnabled: true },
  };
  return { server, run: (request = {}) => findIsbn(ports, { bookId: 7, ...request }) };
}

describe("findIsbn, extractor failures", () => {
  it("says a missing converter means no readable Format", async () => {
    const extractor = new FakeTextExtractor(() =>
      err({ code: "converter_missing", retryable: false, format: "epub", converter: "ebook-convert" }),
    );
    const result = await world("", {}, extractor).run();
    expect(result).toMatchObject({ ok: true, value: { outcome: "no_readable_format", format: null } });
  });

  it("says an extractable-format refusal means no readable Format too", async () => {
    const extractor = new FakeTextExtractor(() =>
      err({ code: "no_extractable_format", retryable: false, formats: ["epub"] }),
    );
    const result = await world("", {}, extractor).run();
    expect(result).toMatchObject({ ok: true, value: { outcome: "no_readable_format" } });
  });

  it("fails the call for an encrypted file, naming its Library", async () => {
    const extractor = new FakeTextExtractor(() => err({ code: "file_encrypted", retryable: false, format: "epub" }));
    const result = await world("", {}, extractor).run();
    expect(result).toMatchObject({ ok: false, error: { code: "file_encrypted", libraryId: "My_Books" } });
  });
});

describe("findIsbn, the text layer", () => {
  it("says a PDF with next to no text has no text layer, though its converter succeeded", async () => {
    const result = await world("Dune", { formats: ["PDF"] }).run();
    expect(result).toMatchObject({ ok: true, value: { outcome: "no_text_layer", format: "pdf", candidates: [] } });
  });

  it("reads a PDF with a text layer", async () => {
    const page = `ISBN ${ISBN} ${"Some page text. ".repeat(40)}`;
    const result = await world(page, { formats: ["PDF"] }).run();
    expect(result).toMatchObject({ ok: true, value: { outcome: "proposal", format: "pdf" } });
  });
});

describe("findIsbn, the Book and the Library", () => {
  it("reads a blank stored ISBN as none, and trims one that has white space around it", async () => {
    const blank = await world(`ISBN ${ISBN}`, { identifiers: { isbn: "   " } }).run();
    expect(blank).toMatchObject({ ok: true, value: { storedIsbn: null } });
    const padded = await world(`ISBN ${ISBN}`, { identifiers: { isbn: ` ${ISBN} ` } }).run();
    expect(padded).toMatchObject({ ok: true, value: { storedIsbn: ISBN, outcome: "already_stored" } });
  });

  it("names the Library of a failed download", async () => {
    const { server, run } = world(`ISBN ${ISBN}`);
    server.failDownloadWith({ code: "timeout", retryable: true, url: "http://x", attempts: 1 });
    expect(await run()).toMatchObject({ ok: false, error: { libraryId: "My_Books" } });
  });

  it("names the Library of a Book lookup that fails", async () => {
    const { server, run } = world(`ISBN ${ISBN}`);
    server.failBookWith({ code: "timeout", retryable: true, url: "http://x", attempts: 1 });
    expect(await run()).toMatchObject({ ok: false, error: { code: "timeout", libraryId: "My_Books" } });
  });

  it("refuses a Library no one has, naming no Library", async () => {
    const result = await world("").run({ library: "Nope" });
    expect(result).toMatchObject({ ok: false, error: { code: "library_not_found" } });
  });

  it("names the Library of a Book that is not there", async () => {
    const result = await world("").run({ bookId: 99 });
    expect(result).toMatchObject({ ok: false, error: { code: "book_not_found", id: "99", libraryId: "My_Books" } });
  });
});
