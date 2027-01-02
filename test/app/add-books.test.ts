// Use-case seam (#33): add local files as Books over FakeContentServer, a fake text extractor, a
// fake metadata reader and a fake path policy. The ticket's three Examples (#204, #341, #198), the
// add roots checked before any read, Calibre's own duplicate check (#555), and every way one file
// can fail without stopping the others: refused, too large, unconfirmed (ADR-0025, ADR-0027).
import { describe, expect, it, vi } from "vitest";
import { addBooks, type AddBooksRequest } from "../../src/app/add-books.js";
import { createCategoryItems } from "../../src/app/category-items.js";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import type { Book } from "../../src/domain/book/book.js";
import type { EmbeddedMetadata } from "../../src/domain/book/file-probe.js";
import type { ContentServerError } from "../../src/domain/content-server/content-server-error.js";
import { err } from "../../src/domain/kernel/result.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer, type UploadedMetadata } from "../fakes/fake-content-server.js";
import { FakeLocalFiles } from "../fakes/fake-local-files.js";
import { FakeMetadataReader } from "../fakes/fake-metadata-reader.js";
import { FakeTextExtractor } from "../fakes/fake-text-extractor.js";
import { FakeSigner } from "../fakes/fake-signer.js";
import { ManualClock } from "../fakes/manual-clock.js";

const testLibrary = aLibrary({ id: "test-library", name: "test-library" });
const work = aLibrary({ id: "Work", name: "Work" });
const url = "http://localhost:8080";
const OWN_ISBN = "9780306406157";
/** OWN_ISBN as an ISBN-10: the same ISBN (ADR-0033). */
const OWN_ISBN_10 = "0306406152";
/** The one search that finds a Library Book under either form of OWN_ISBN (#232). */
const OWN_ISBN_QUERY = `identifiers:isbn:${OWN_ISBN} or identifiers:isbn:${OWN_ISBN_10}`;
/** A Pragmatic Bookshelf ad entry for another book (#198): its ISBN is never the file's. */
const AD = "You May Be Interested In…\nA Common-Sense Guide\n(218 pages) ISBN: 9781680502442 $45.95\n";

interface World {
  books?: Book[];
  /** Search expressions the fake answers, with the ids they match. */
  matches?: Record<string, number[]>;
  /** File contents by path, all under /books; the fake extractor reads them as the text. */
  files?: Record<string, string>;
  /** Embedded metadata by file content. */
  embedded?: Record<string, EmbeddedMetadata>;
  /** What Calibre reads from an uploaded file, by file name. */
  uploads?: Record<string, UploadedMetadata>;
  twoLibraries?: boolean;
  /** Files that may not be read. */
  locked?: string[];
}

function world(given: World = {}) {
  const libraries = given.twoLibraries ? [testLibrary, work] : [testLibrary];
  const server = new FakeContentServer({
    info: { libraries, defaultLibraryId: testLibrary.id },
    books: { [testLibrary.id]: given.books ?? [], [work.id]: [] },
    matches: { [testLibrary.id]: given.matches ?? {} },
    uploads: given.uploads ?? {},
  });
  const files = new FakeLocalFiles({ roots: ["/books"], files: given.files ?? {}, locked: given.locked ?? [] });
  const extractor = new FakeTextExtractor();
  const metadata = new FakeMetadataReader(given.embedded ?? {});
  const ports = {
    server,
    writes: server,
    libraries: createLibraryResolver({ server }),
    files,
    extractor,
    metadata,
    clock: new ManualClock(),
    signer: new FakeSigner(),
    items: createCategoryItems({ server }),
  };
  const add = (request: Partial<AddBooksRequest>) =>
    addBooks(ports, { paths: [], library: testLibrary.id, allowDuplicate: false, ...request });
  return { server, files, extractor, metadata, add };
}

async function stored(server: FakeContentServer, id: number): Promise<Book | undefined> {
  const read = await server.book(testLibrary.id, id);
  return read.ok ? read.value : undefined;
}

describe("addBooks, the ticket's Examples", () => {
  it("does not upload a slug-named file whose title the Library holds (#204, Example 1)", async () => {
    const { server, add } = world({
      books: [aBook({ id: 210, title: "Advanced Microservices", authors: ["Thomas Hunter II"] })],
      matches: { 'title:"Advanced Microservices"': [210] },
      files: { "/books/advanced-microservices.pdf": "Chapter 1. Services" },
    });

    const result = await add({ paths: ["/books/advanced-microservices.pdf"] });

    expect({ result, uploads: server.uploads }).toEqual({
      result: {
        ok: true,
        value: {
          libraryId: "test-library",
          files: [
            {
              outcome: "duplicate",
              path: "/books/advanced-microservices.pdf",
              title: "Advanced Microservices",
              duplicateOf: [210],
              reason: "title",
            },
          ],
        },
      },
      uploads: [],
    });
  });

  it("adds the first of two files with one ISBN and reports the second as its duplicate (#341, Example 2)", async () => {
    const text = `Go in Practice\nISBN ${OWN_ISBN}`;
    const { server, add } = world({
      files: { "/books/go-in-practice.epub": text, "/books/go-in-practice-print.pdf": text },
      uploads: { "go-in-practice.epub": { title: "Go in Practice", authors: ["Matt Butcher"] } },
    });

    const result = await add({ paths: ["/books/go-in-practice.epub", "/books/go-in-practice-print.pdf"] });

    expect({ files: result.ok && result.value.files, uploads: server.uploads.map((u) => u.name) }).toEqual({
      files: [
        {
          outcome: "added",
          path: "/books/go-in-practice.epub",
          bookId: 1,
          title: "Go in Practice",
          fixed: ["identifiers"],
        },
        {
          outcome: "duplicate",
          path: "/books/go-in-practice-print.pdf",
          title: "Go In Practice Print",
          duplicateOf: [1],
          reason: "isbn",
        },
      ],
      uploads: ["go-in-practice.epub"],
    });
  });

  it("fixes a slug title Calibre stored with one set-fields, title and the found ISBN (Example 3)", async () => {
    const { server, add } = world({
      files: { "/books/learning-go-2nd-edition.epub": `Learning Go\nISBN-13: 978-0-306-40615-7\n…\n${AD}` },
    });

    const result = await add({ paths: ["/books/learning-go-2nd-edition.epub"] });

    expect({ result, writes: server.writes }).toEqual({
      result: {
        ok: true,
        value: {
          libraryId: "test-library",
          files: [
            {
              outcome: "added",
              path: "/books/learning-go-2nd-edition.epub",
              bookId: 1,
              title: "Learning Go 2nd Edition",
              fixed: ["title", "identifiers"],
            },
          ],
        },
      },
      writes: [
        {
          method: "setFields",
          libraryId: "test-library",
          bookId: 1,
          changes: { title: "Learning Go 2nd Edition", identifiers: { isbn: OWN_ISBN } },
        },
      ],
    });
  });

  it("ignores an ISBN that appears only in back-matter ads (#198, Example 3)", async () => {
    const { server, add } = world({ files: { "/books/learning-go-2nd-edition.epub": `Learning Go\n…\n${AD}` } });

    await add({ paths: ["/books/learning-go-2nd-edition.epub"] });

    expect(server.writes.map((w) => w.changes)).toEqual([{ title: "Learning Go 2nd Edition" }]);
  });
});

describe("addBooks before the upload", () => {
  it("refuses a path outside the add roots before reading anything, and goes on with the next file", async () => {
    const { server, files, extractor, add } = world({ files: { "/books/dune.epub": "Dune" } });

    const result = await add({ paths: ["/etc/passwd", "/books/dune.epub"] });

    expect({
      first: result.ok && result.value.files[0],
      second: result.ok && result.value.files[1]?.outcome,
      read: files.read,
      extracted: extractor.calls.length,
      uploads: server.uploads.map((u) => u.name),
    }).toEqual({
      first: {
        outcome: "refused",
        path: "/etc/passwd",
        error: { code: "path_not_allowed", path: "/etc/passwd", roots: ["/books"] },
      },
      second: "added",
      read: ["/books/dune.epub"],
      extracted: 1,
      uploads: ["dune.epub"],
    });
  });

  it("refuses a path with no file behind it", async () => {
    const result = await world().add({ paths: ["/books/missing.pdf"] });
    expect(result.ok && result.value.files).toEqual([
      { outcome: "refused", path: "/books/missing.pdf", error: { code: "file_not_found", path: "/books/missing.pdf" } },
    ]);
  });

  it("searches by the embedded title and authors, not the file name", async () => {
    const { server, add } = world({
      books: [aBook({ id: 5, title: "Dune", authors: ["Frank Herbert"] })],
      matches: { 'title:"Dune"': [5] },
      files: { "/books/scan-0042.pdf": "dune text" },
      embedded: { "dune text": { title: "Dune", authors: ["Frank Herbert"] } },
    });

    const result = await add({ paths: ["/books/scan-0042.pdf"] });

    expect([result.ok && result.value.files[0], server.uploads]).toEqual([
      { outcome: "duplicate", path: "/books/scan-0042.pdf", title: "Dune", duplicateOf: [5], reason: "title" },
      [],
    ]);
  });

  it("finds a duplicate by the ISBN the Library already holds", async () => {
    const { add } = world({
      books: [aBook({ id: 8, title: "Something Else Entirely", identifiers: { isbn: OWN_ISBN } })],
      matches: { [OWN_ISBN_QUERY]: [8] },
      files: { "/books/x.epub": `ISBN ${OWN_ISBN}` },
    });

    const result = await add({ paths: ["/books/x.epub"] });

    expect(result.ok && result.value.files[0]).toMatchObject({
      outcome: "duplicate",
      duplicateOf: [8],
      reason: "isbn",
    });
  });

  it("uploads a duplicate when allowDuplicate is set, with Calibre's own check off too", async () => {
    const { server, add } = world({
      books: [aBook({ id: 210, title: "Advanced Microservices", authors: ["Unknown"] })],
      matches: { 'title:"Advanced Microservices"': [210] },
      files: { "/books/advanced-microservices.pdf": "text" },
    });

    const result = await add({ paths: ["/books/advanced-microservices.pdf"], allowDuplicate: true });

    expect([result.ok && result.value.files[0]?.outcome, server.uploads, server.searches]).toEqual([
      "added",
      [{ libraryId: "test-library", name: "advanced-microservices.pdf", allowDuplicate: true }],
      [],
    ]);
  });

  it("refuses a damaged file instead of uploading it: Calibre does not check files (#31)", async () => {
    const { server, files } = world({ files: { "/books/big.pdf": "\u0000\u0000" } });
    const extractor = new FakeTextExtractor(() =>
      err({ code: "file_corrupted", retryable: false, format: "pdf", detail: "x" }),
    );
    const ports = {
      server,
      writes: server,
      libraries: createLibraryResolver({ server }),
      files,
      extractor,
      metadata: new FakeMetadataReader(),
      clock: new ManualClock(),
      signer: new FakeSigner(),
      items: createCategoryItems({ server }),
    };

    const result = await addBooks(ports, { paths: ["/books/big.pdf"], library: testLibrary.id, allowDuplicate: false });

    expect([result.ok && result.value.files[0], server.uploads]).toEqual([
      {
        outcome: "refused",
        path: "/books/big.pdf",
        error: { code: "file_corrupted", retryable: false, format: "pdf", detail: "x" },
      },
      [],
    ]);
  });

  it("refuses a file when the duplicate check cannot search, and uploads nothing", async () => {
    const timeout: ContentServerError = { code: "timeout", retryable: true, url, attempts: 3 };
    const { server, add } = world({ files: { "/books/dune.epub": "Dune" } });
    server.failSearchWith(timeout);

    const result = await add({ paths: ["/books/dune.epub"] });

    expect([result.ok && result.value.files[0], server.uploads]).toEqual([
      { outcome: "refused", path: "/books/dune.epub", error: timeout },
      [],
    ]);
  });

  it("refuses a call that names no Library while two are served, before opening any file (ADR-0026)", async () => {
    const { files, add } = world({ twoLibraries: true, files: { "/books/dune.epub": "Dune" } });

    const result = await add({ paths: ["/books/dune.epub"], library: undefined });

    expect([result, files.opened]).toEqual([
      {
        ok: false,
        error: {
          code: "library_not_found",
          reason: "write_needs_library",
          libraryId: null,
          known: ["test-library", "Work"],
        },
      },
      [],
    ]);
  });
});

describe("addBooks at and after the upload", () => {
  it("reports Calibre's own duplicate, naming the one Book with that title (#555)", async () => {
    const { add } = world({
      books: [aBook({ id: 5, title: "Dune", authors: ["Frank Herbert"] })],
      matches: { 'title:"Dune"': [5] },
      files: { "/books/x123.epub": "text" },
      uploads: { "x123.epub": { title: "Dune", authors: ["Frank Herbert"] } },
    });

    const result = await add({ paths: ["/books/x123.epub"] });

    expect(result.ok && result.value.files).toEqual([
      { outcome: "duplicate", path: "/books/x123.epub", title: "Dune", duplicateOf: [5], reason: "calibre" },
    ]);
  });

  it("refuses a file Calibre finds too large, and goes on with the next one (#191)", async () => {
    const tooLarge: ContentServerError = {
      code: "upload_too_large",
      retryable: false,
      url,
      reason: "The entity sent with the request exceeds the maximum allowed bytes (1048).",
    };
    const { server, add } = world({ files: { "/books/a.epub": "a", "/books/b.epub": "b" } });
    server.failNext("addBook", tooLarge);

    const result = await add({ paths: ["/books/a.epub", "/books/b.epub"] });

    expect(result.ok && result.value.files.map((f) => (f.outcome === "refused" ? f.error : f.outcome))).toEqual([
      tooLarge,
      "added",
    ]);
  });

  it("reports an upload with no answer as unconfirmed, sent once (ADR-0025)", async () => {
    const { server, add } = world({ files: { "/books/a.epub": "a" } });
    server.failNext("addBook", { code: "write_unconfirmed", retryable: false, url }, { afterApplying: true });

    const result = await add({ paths: ["/books/a.epub"] });

    expect([result.ok && result.value.files, server.uploads.length, server.writes]).toEqual([
      [{ outcome: "unconfirmed", path: "/books/a.epub" }],
      1,
      [],
    ]);
  });

  it("keeps a file added when its metadata fix fails, and says which code the fix got", async () => {
    const { server, add } = world({ files: { "/books/learning-go.epub": "text" } });
    server.failNext("setFields", { code: "write_access_denied", retryable: false, url, reason: "no" });

    const result = await add({ paths: ["/books/learning-go.epub"] });

    expect([result.ok && result.value.files, (await stored(server, 1))?.title]).toEqual([
      [
        {
          outcome: "added",
          path: "/books/learning-go.epub",
          bookId: 1,
          title: "learning-go",
          fixed: [],
          fixFailed: "write_access_denied",
        },
      ],
      "learning-go",
    ]);
  });

  it("sends no set-fields when Calibre stored metadata as good as the probe's", async () => {
    const { server, add } = world({
      files: { "/books/dune.epub": "text" },
      uploads: { "dune.epub": { title: "Dune", authors: ["Frank Herbert"] } },
    });

    const result = await add({ paths: ["/books/dune.epub"] });

    expect([result.ok && result.value.files[0], server.writes]).toEqual([
      { outcome: "added", path: "/books/dune.epub", bookId: 1, title: "Dune", fixed: [] },
      [],
    ]);
  });
});

// #232, ADR-0033: an ISBN-10 and its ISBN-13 are one ISBN; this server writes the ISBN-13.
describe("addBooks with both ISBN forms (#232)", () => {
  it("does not upload a file with the ISBN-10 of a Library Book stored with the ISBN-13", async () => {
    const { server, add } = world({
      books: [aBook({ id: 8, title: "Something Else Entirely", identifiers: { isbn: OWN_ISBN } })],
      matches: { [OWN_ISBN_QUERY]: [8] },
      files: { "/books/x.epub": `ISBN ${OWN_ISBN_10}` },
    });

    const result = await add({ paths: ["/books/x.epub"] });

    expect([result.ok && result.value.files[0], server.uploads]).toEqual([
      { outcome: "duplicate", path: "/books/x.epub", title: "x", duplicateOf: [8], reason: "isbn" },
      [],
    ]);
  });

  it("does not upload a file with the ISBN-13 of a Library Book stored with the ISBN-10", async () => {
    const { server, add } = world({
      books: [aBook({ id: 8, title: "Something Else Entirely", identifiers: { isbn: "0-306-40615-2" } })],
      matches: { [OWN_ISBN_QUERY]: [8] },
      files: { "/books/x.epub": `ISBN ${OWN_ISBN}` },
    });

    const result = await add({ paths: ["/books/x.epub"] });

    expect([result.ok && result.value.files[0], server.uploads]).toEqual([
      { outcome: "duplicate", path: "/books/x.epub", title: "x", duplicateOf: [8], reason: "isbn" },
      [],
    ]);
  });

  it("reports a later file with the other ISBN form of an earlier file as its duplicate", async () => {
    const { server, add } = world({
      files: { "/books/a.epub": `ISBN ${OWN_ISBN}`, "/books/b.pdf": `ISBN ${OWN_ISBN_10}` },
    });

    const result = await add({ paths: ["/books/a.epub", "/books/b.pdf"] });

    expect([result.ok && result.value.files[1], server.uploads.map((u) => u.name)]).toEqual([
      { outcome: "duplicate", path: "/books/b.pdf", title: "b", duplicateOf: [1], reason: "isbn" },
      ["a.epub"],
    ]);
  });

  it("writes the ISBN-10 found in the file's text as its ISBN-13", async () => {
    const { server, add } = world({
      files: { "/books/dune.epub": "Dune\nISBN 0-306-40615-2" },
      uploads: { "dune.epub": { title: "Dune", authors: ["Frank Herbert"] } },
    });

    await add({ paths: ["/books/dune.epub"] });

    expect(server.writes.map((w) => w.changes)).toEqual([{ identifiers: { isbn: OWN_ISBN } }]);
  });

  it("writes an ISBN-10 Calibre took from the embedded metadata as its ISBN-13", async () => {
    const { server, add } = world({
      files: { "/books/dune.epub": "Dune" },
      uploads: {
        "dune.epub": { title: "Dune", authors: ["Frank Herbert"], identifiers: { isbn: "0-306-40615-2", url: "u" } },
      },
    });

    const result = await add({ paths: ["/books/dune.epub"] });

    expect([result.ok && result.value.files[0], (await stored(server, 1))?.identifiers]).toEqual([
      { outcome: "added", path: "/books/dune.epub", bookId: 1, title: "Dune", fixed: ["identifiers"] },
      { isbn: OWN_ISBN, url: "u" },
    ]);
  });

  it("leaves a stored ISBN-13 or a checksum-invalid stored ISBN as Calibre took it", async () => {
    const { server, add } = world({
      files: { "/books/a.epub": `ISBN ${OWN_ISBN_10}`, "/books/b.epub": "b" },
      uploads: {
        "a.epub": { title: "A", authors: ["X"], identifiers: { isbn: "978-0-306-40615-7" } },
        "b.epub": { title: "B", authors: ["Y"], identifiers: { isbn: "0-306-40615-3" } },
      },
    });

    await add({ paths: ["/books/a.epub", "/books/b.epub"] });

    expect(server.writes).toEqual([]);
  });
});

// Edges found by the mutation run (ADR-0018): each reads one input the cases above leave fixed.
describe("addBooks edges", () => {
  const timeout: ContentServerError = { code: "timeout", retryable: true, url, attempts: 3 };

  it("names the format by the lower-case extension for both readers", async () => {
    const { extractor, metadata, add } = world({ files: { "/books/DUNE.PDF": "text" } });
    await add({ paths: ["/books/DUNE.PDF"] });
    expect([extractor.calls.map((c) => c.format), metadata.calls.map((c) => c.format)]).toEqual([["pdf"], ["pdf"]]);
  });

  it("uploads a file the converter cannot read for another reason, only without an ISBN", async () => {
    const { server, files } = world({ files: { "/books/dune.epub": "ISBN 978-0-306-40615-7" } });
    const extractor = new FakeTextExtractor(() =>
      err({ code: "converter_missing", retryable: false, format: "epub", converter: "ebook-convert" }),
    );
    const ports = {
      server,
      writes: server,
      libraries: createLibraryResolver({ server }),
      files,
      extractor,
      metadata: new FakeMetadataReader(),
      clock: new ManualClock(),
      signer: new FakeSigner(),
      items: createCategoryItems({ server }),
    };
    const result = await addBooks(ports, {
      paths: ["/books/dune.epub"],
      library: testLibrary.id,
      allowDuplicate: false,
    });
    expect([result.ok && result.value.files[0]?.outcome, server.writes]).toEqual(["added", []]);
  });

  it("refuses a file when a candidate Book cannot be read", async () => {
    const { server, add } = world({
      books: [aBook({ id: 5, title: "Dune" })],
      matches: { 'title:"Dune"': [5] },
      files: { "/books/dune.epub": "text" },
      embedded: { text: { title: "Dune" } },
    });
    server.failSummariesWith(timeout);
    const result = await add({ paths: ["/books/dune.epub"] });
    expect([result.ok && result.value.files[0], server.uploads]).toEqual([
      { outcome: "refused", path: "/books/dune.epub", error: timeout },
      [],
    ]);
  });

  it("skips a search hit the Library no longer holds", async () => {
    const { add } = world({
      matches: { 'title:"Dune"': [99] },
      files: { "/books/dune.epub": "x" },
      embedded: { x: { title: "Dune" } },
    });
    const result = await add({ paths: ["/books/dune.epub"] });
    expect(result.ok && result.value.files[0]?.outcome).toBe("added");
  });

  it("reports Calibre's duplicate without a Book id when its title has no words or the lookup fails", async () => {
    const wordless = world({
      books: [aBook({ id: 5, title: "—", authors: ["A"] })],
      files: { "/books/a.epub": "a" },
      uploads: { "a.epub": { title: "—", authors: ["A"] } },
    });
    const failing = world({
      books: [aBook({ id: 5, title: "Dune", authors: ["A"] })],
      matches: { 'title:"Dune"': [5] },
      files: { "/books/a.epub": "a" },
      uploads: { "a.epub": { title: "Dune", authors: ["A"] } },
    });
    const read = failing.server.bookSummaries.bind(failing.server);
    // The check before the upload finds no candidate, and a read of no ids sends no request.
    vi.spyOn(failing.server, "bookSummaries").mockImplementation((libraryId, ids) =>
      ids.length === 0 ? read(libraryId, ids) : Promise.resolve(err(timeout)),
    );
    const results = [await wordless.add({ paths: ["/books/a.epub"] }), await failing.add({ paths: ["/books/a.epub"] })];
    expect(results.map((r) => r.ok && r.value.files[0])).toEqual([
      { outcome: "duplicate", path: "/books/a.epub", title: "—", duplicateOf: [], reason: "calibre" },
      { outcome: "duplicate", path: "/books/a.epub", title: "Dune", duplicateOf: [], reason: "calibre" },
    ]);
  });

  it("keeps Calibre's answer and fixes nothing when the added Book cannot be read back", async () => {
    const { server, add } = world({
      files: { "/books/learning-go.epub": "ISBN 978-0-306-40615-7" },
      uploads: { "learning-go.epub": { title: "learning-go", authors: ["Unknown"] } },
    });
    server.failBookWith(timeout);
    const result = await add({ paths: ["/books/learning-go.epub"] });
    expect([result.ok && result.value.files[0], server.writes]).toEqual([
      { outcome: "added", path: "/books/learning-go.epub", bookId: 1, title: "learning-go", fixed: [] },
      [],
    ]);
  });
});

// #809: the title words lose a symbol, and a short title has more hits than one Search page. No
// `matches` here: the fake answers the title searches from the Books it holds, as Calibre does (#802).
describe("addBooks, a title with a symbol", () => {
  it("does not upload a file whose copy lists its authors in another order", async () => {
    const { server, add } = world({
      books: [aBook({ id: 7, title: "C++ Primer", authors: ["Stanley Lippman", "Barbara Moo"] })],
      files: { "/books/primer.epub": "text" },
      embedded: { text: { title: "C++ Primer", authors: ["Barbara Moo", "Stanley Lippman"] } },
    });

    const result = await add({ paths: ["/books/primer.epub"] });

    expect([result.ok && result.value.files[0], server.uploads]).toEqual([
      { outcome: "duplicate", path: "/books/primer.epub", title: "C++ Primer", duplicateOf: [7], reason: "title" },
      [],
    ]);
  });

  it("names the Book Calibre's own check skipped, not the one without the symbol", async () => {
    const { add } = world({
      books: [
        aBook({ id: 4, title: "C Primer", authors: ["Stanley Lippman"] }),
        aBook({ id: 5, title: "C++ Primer", authors: ["Stanley Lippman"] }),
      ],
      files: { "/books/x123.epub": "text" },
      uploads: { "x123.epub": { title: "C++ Primer", authors: ["Stanley Lippman"] } },
    });

    const result = await add({ paths: ["/books/x123.epub"] });

    expect(result.ok && result.value.files).toEqual([
      { outcome: "duplicate", path: "/books/x123.epub", title: "C++ Primer", duplicateOf: [5], reason: "calibre" },
    ]);
  });

  it("looks a plain title with a subtitle up with one search after Calibre's own check", async () => {
    const { server, add } = world({
      books: [aBook({ id: 6, title: "Clean Code: A Handbook", authors: ["Robert C. Martin"] })],
      files: { "/books/x123.epub": "text" },
      uploads: { "x123.epub": { title: "Clean Code: A Handbook", authors: ["Robert C. Martin"] } },
    });

    const result = await add({ paths: ["/books/x123.epub"] });

    expect([result.ok && result.value.files[0], server.searches.map((s) => s.query)]).toEqual([
      {
        outcome: "duplicate",
        path: "/books/x123.epub",
        title: "Clean Code: A Handbook",
        duplicateOf: [6],
        reason: "calibre",
      },
      ['title:"x123"', 'title:"Clean Code A Handbook"'],
    ]);
  });

  it("finds a copy that sorts after 120 other hits of its short title, reading the hits at once", async () => {
    const others = Array.from({ length: 120 }, (_, at) =>
      aBook({ id: at + 1, title: `Concurrency in Go, part ${at + 1}`, authors: ["Katherine Cox-Buday"] }),
    );
    const { server, add } = world({
      books: [...others, aBook({ id: 121, title: "Go", authors: ["Rob Pike"] })],
      files: { "/books/go.epub": "text" },
      embedded: { text: { title: "Go", authors: ["Rob Pike"] } },
    });
    const summaries = vi.spyOn(server, "bookSummaries");

    const result = await add({ paths: ["/books/go.epub"] });

    expect([result.ok && result.value.files[0], summaries.mock.calls.map(([, ids]) => ids.length)]).toEqual([
      { outcome: "duplicate", path: "/books/go.epub", title: "Go", duplicateOf: [121], reason: "title" },
      [121],
    ]);
  });
});

// #811: the search for "C# Primer Plus" also finds "C Primer Plus", so the rule must tell them apart.
describe("addBooks, C, C++ and C# titles", () => {
  const authors = ["Stephen Prata"];

  it.each([
    ["C Primer Plus", "C++ Primer Plus"],
    ["C Primer Plus", "C# Primer Plus"],
    ["C++ Primer Plus", "C Primer Plus"],
    ["C++ Primer Plus", "C# Primer Plus"],
    ["C# Primer Plus", "C Primer Plus"],
    ["C# Primer Plus", "C++ Primer Plus"],
  ])("uploads a file while the Library holds %s: %s", async (held, title) => {
    const { add } = world({
      books: [aBook({ id: 3, title: held, authors })],
      files: { "/books/primer.epub": "text" },
      embedded: { text: { title, authors } },
      uploads: { "primer.epub": { title, authors } },
    });

    const result = await add({ paths: ["/books/primer.epub"] });

    expect(result.ok && result.value.files).toMatchObject([{ outcome: "added", title }]);
  });

  it("names the C# Book Calibre's own check skipped, not the C one", async () => {
    const { add } = world({
      books: [aBook({ id: 4, title: "C Primer", authors }), aBook({ id: 5, title: "C# Primer", authors })],
      files: { "/books/x123.epub": "text" },
      uploads: { "x123.epub": { title: "C# Primer", authors } },
    });

    const result = await add({ paths: ["/books/x123.epub"] });

    expect(result.ok && result.value.files).toMatchObject([
      { outcome: "duplicate", duplicateOf: [5], reason: "calibre" },
    ]);
  });
});

// #862: the search for one volume also finds the others, so the rule must tell their numbers apart.
describe("addBooks, numbered volumes", () => {
  const authors = ["Voltaire"];
  const adding = (title: string) =>
    world({
      books: [aBook({ id: 19, title: "Candide (Book 1)", authors })],
      files: { "/books/candide.epub": "text" },
      embedded: { text: { title, authors } },
      uploads: { "candide.epub": { title, authors } },
    }).add({ paths: ["/books/candide.epub"] });

  it("uploads volume 2 while the Library holds volume 1", async () => {
    const result = await adding("Candide (Book 2)");
    expect(result.ok && result.value.files).toMatchObject([{ outcome: "added", title: "Candide (Book 2)" }]);
  });

  it("does not upload a copy of volume 1 that writes its number another way", async () => {
    const result = await adding("Candide [Book One]");
    expect(result.ok && result.value.files).toMatchObject([
      { outcome: "duplicate", duplicateOf: [19], reason: "title" },
    ]);
  });
});

describe("addBooks, an unreadable file (#868)", () => {
  it.each([
    ["paths", { paths: ["/books/a.epub", "/books/b.epub", "/books/c.epub"] }, "/books/"],
    ["folder", { folder: "/books", paths: undefined }, ""],
  ])("with %s, refuses it and adds the files before and after it", async (_, request, prefix) => {
    const { add } = world({
      files: { "/books/a.epub": "Alpha", "/books/b.epub": "Bravo", "/books/c.epub": "Charlie" },
      locked: ["/books/b.epub"],
    });

    const result = await add(request);

    expect(result.ok && result.value.files.map((file) => [file.path, file.outcome])).toEqual([
      [`${prefix}a.epub`, "added"],
      [`${prefix}b.epub`, "refused"],
      [`${prefix}c.epub`, "added"],
    ]);
  });
});
