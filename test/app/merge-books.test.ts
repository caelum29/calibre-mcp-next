// Use-case seam (#493, ADR-0043): merge Source Books into a Target Book over FakeContentServer, a fake Signer
// and a fixed clock. A first call makes the Preview of the whole merge; a call with an accepted Confirmation
// moves the Formats, the Fields and the cover and sends the Source Books to the trash last, unless a Book
// changed since; a failed step stops the rest. Examples from the ticket and the Old server's merge tests.
import { describe, expect, it } from "vitest";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import { mergeBooks, type MergeBooksRequest } from "../../src/app/merge-books.js";
import type { AddDataFileCall, AddFormatCall, SetFieldsCall } from "../../src/app/ports/content-server.js";
import type { Book } from "../../src/domain/book/book.js";
import { withoutCoverQuery } from "../../src/domain/book/book-files.js";
import type { ContentServerError } from "../../src/domain/content-server/content-server-error.js";
import { err } from "../../src/domain/kernel/result.js";
import { CONFIRMATION_TTL_MS } from "../../src/domain/write/confirmation.js";
import { aBook, aLibrary, anAnnotation } from "../fakes/builders.js";
import { coverKey, FakeContentServer, formatFileKey } from "../fakes/fake-content-server.js";
import { FakeSigner } from "../fakes/fake-signer.js";

const NOW = Date.parse("2026-11-30T12:00:00Z");
const PREVIEWED = "2026-11-26T07:50:17+00:00";
const EDITED = "2026-11-30T11:59:00+00:00";
const url = "http://localhost:8080";
const testLibrary = aLibrary({ id: "test-library", name: "test-library" });
const work = aLibrary({ id: "Work", name: "Work" });
const link = (id: number) => `${url}/#book_id=${id}&library_id=test-library&panel=book_details`;

const bytesOf = (text: string) => new TextEncoder().encode(text);
const SOURCE_EPUB = bytesOf("the EPUB of Book 1429");
const SOURCE_COVER = { bytes: bytesOf("the cover of Book 1429"), mimeType: "image/jpeg" };

const emma: Partial<Book> = { title: "Emma", authors: ["Jane Austen"], lastModified: PREVIEWED };

interface Shelf {
  /** Changes to Book 327, the Target Book. */
  target?: Partial<Book>;
  /** Changes to Book 1429, the first Source Book. */
  source?: Partial<Book>;
  /** The Books without a cover; Book 327 unless given. */
  coverless?: number[];
  /** Serve the Work Library too. */
  two?: boolean;
  /** Formats whose file is gone from the disk (#960). */
  missingFiles?: string[];
}

/** test-library with three copies of Emma: 327 (a PDF), 1429 (a PDF, an EPUB, more Fields) and 1500 (a MOBI). */
function shelf({
  target = {},
  source = {},
  coverless = [327],
  two = false,
  missingFiles,
}: Shelf = {}): FakeContentServer {
  return new FakeContentServer({
    ...(missingFiles && { missingFiles }),
    info: { libraries: two ? [testLibrary, work] : [testLibrary], defaultLibraryId: testLibrary.id },
    books: {
      [testLibrary.id]: [
        aBook({ id: 327, ...emma, formats: ["PDF"], tags: ["Novel"], comments: "<p>mine</p>", ...target }),
        aBook({
          id: 1429,
          ...emma,
          formats: ["PDF", "EPUB"],
          tags: ["novel", "Classic"],
          publisher: "Penguin",
          published: "2003-01-14T22:00:00+00:00",
          series: { name: "Austen", index: 4 },
          rating: 4.5,
          identifiers: { isbn: "9780141439587" },
          comments: "<p>theirs</p>",
          ...source,
        }),
        aBook({ id: 1500, ...emma, formats: ["MOBI", "EPUB"] }),
      ],
      [work.id]: [],
    },
    files: {
      [formatFileKey(testLibrary.id, 327, "PDF")]: new Uint8Array(300),
      [formatFileKey(testLibrary.id, 1429, "PDF")]: new Uint8Array(200),
      [formatFileKey(testLibrary.id, 1429, "EPUB")]: SOURCE_EPUB,
    },
    covers: { [coverKey(testLibrary.id, 1429)]: SOURCE_COVER },
    matches: { [testLibrary.id]: Object.fromEntries(coverless.map((id) => [withoutCoverQuery(id), [id]])) },
    annotations: {
      [testLibrary.id]: [anAnnotation({ bookId: 1429 }), anAnnotation({ bookId: 1429 }), anAnnotation({ bookId: 327 })],
    },
  });
}

function portsOver(server: FakeContentServer, now = NOW) {
  return {
    server,
    writes: server,
    libraries: createLibraryResolver({ server }),
    signer: new FakeSigner(),
    clock: { now: () => now },
    settings: { serverUrl: url },
  };
}

const run = (server: FakeContentServer, request: MergeBooksRequest) => mergeBooks(portsOver(server), request);

const MERGE = { targetId: 327, sourceIds: [1429] };

/** The Preview the call made, or a failure of the test. */
async function previewOf(server: FakeContentServer, request: MergeBooksRequest = MERGE) {
  const preview = await run(server, request);
  if (!preview.ok || preview.value.outcome !== "preview") throw new Error(`no Preview: ${JSON.stringify(preview)}`);
  return preview.value;
}

/** The call again, with the Confirmation of its own Preview accepted. */
async function confirmed(server: FakeContentServer, request: MergeBooksRequest = MERGE) {
  const { confirmation } = await previewOf(server, request);
  return run(server, { ...request, confirmation: { token: confirmation, accepted: true } });
}

/** The ids of the three Books the Library still has. */
async function left(server: FakeContentServer): Promise<number[]> {
  const found = await server.bookSummaries(testLibrary.id, [327, 1429, 1500]);
  return found.ok ? found.value.map((book) => book.id) : [];
}

async function bookNow(server: FakeContentServer, id = 327): Promise<Book | undefined> {
  const found = await server.book(testLibrary.id, id);
  return found.ok ? found.value : undefined;
}

const accepted = (token: string) => ({ token, accepted: true });
const noBook = (ids: number[]) => err({ code: "book_not_found", ids, libraryId: "test-library" });

/** Every write that reached the port. */
const written = (server: FakeContentServer) => [server.formatUploads, server.writes, server.deletions];
const NOTHING_WRITTEN = [[], [], []];

describe("mergeBooks: the Preview", () => {
  it("shows the whole merge with a Confirmation, and writes nothing", async () => {
    const server = shelf();
    const preview = await previewOf(server);
    expect(preview).toMatchObject({
      outcome: "preview",
      libraryId: "test-library",
      targetId: 327,
      sourceIds: [1429],
      link: link(327),
      formats: [
        { format: "PDF", sourceId: 1429, action: "dropped", size: 200 },
        { format: "EPUB", sourceId: 1429, action: "moves", size: SOURCE_EPUB.length },
      ],
      coverFrom: 1429,
      expiresAt: new Date(NOW + CONFIRMATION_TTL_MS).toISOString(),
    });
    expect(preview.fields).toEqual([
      { field: "publisher", before: null, after: "Penguin" },
      { field: "rating", before: 0, after: 4.5 },
      { field: "pubdate", before: null, after: "2003-01-15" },
      { field: "series", before: null, after: "Austen" },
      { field: "series_index", before: null, after: 4 },
      { field: "tags", before: ["Novel"], after: ["Novel", "Classic"] },
      // Book text: a Preview gives its length, never its words
      { field: "comments", before: "11 chars", after: "26 chars" },
      { field: "identifiers", before: {}, after: { isbn: "9780141439587" } },
    ]);
    expect(written(server)).toEqual(NOTHING_WRITTEN);
  });

  it("carries the group's facts of calibre_find_duplicates and each Source Book's Annotation count", async () => {
    const { facts } = await previewOf(shelf());
    expect(facts.verdict).toBe("same");
    expect(facts.books.map(({ id, title, authors, annotationCount }) => [id, title, authors, annotationCount])).toEqual(
      [
        [327, "Emma", ["Jane Austen"], null],
        [1429, "Emma", ["Jane Austen"], 2],
      ],
    );
    expect(facts.shared.map(({ fact }) => fact)).toEqual(["same_work", "same_authors"]);
    expect(facts.differ).toEqual([{ fact: "both_have_format", bookIds: [327, 1429], value: "PDF", sizes: [300, 200] }]);
  });

  it("gives the verdict of Books that are not the same work", async () => {
    const { facts } = await previewOf(shelf({ source: { title: "Persuasion" } }));
    expect(facts.verdict).toBe("different");
  });

  it("says why there are no Annotation counts for a login that may not read them", async () => {
    const server = shelf();
    server.failAnnotationsWith({ code: "calibre_too_old", retryable: false, url, needed: "9.18" });
    const preview = await previewOf(server);
    expect(preview.annotationsUnavailable).toBe("calibre_too_old");
    expect(preview.facts.books.map((book) => book.annotationCount)).toEqual([null, null]);
  });

  it("takes the cover of the first Source Book that has one, and none for a Target Book with its own", async () => {
    const both = { targetId: 327, sourceIds: [1500, 1429] };
    expect((await previewOf(shelf({ coverless: [327, 1500] }), both)).coverFrom).toBe(1429);
    expect((await previewOf(shelf({ coverless: [327, 1500, 1429] }), both)).coverFrom).toBeNull();
    expect((await previewOf(shelf({ coverless: [] }))).coverFrom).toBeNull();
  });
});

describe("mergeBooks: a call refused before any Preview", () => {
  it.each([
    ["no Source Book", { targetId: 327, sourceIds: [] }, "no_sources"],
    ["the Target Book as a Source Book", { targetId: 327, sourceIds: [1429, 327] }, "target_in_sources"],
    ["11 Source Books", { targetId: 327, sourceIds: Array.from({ length: 11 }, (_, i) => i + 1) }, "too_many_sources"],
  ])("refuses %s as invalid_input", async (_, request, reason) => {
    const server = shelf();
    expect(await run(server, request)).toMatchObject({ ok: false, error: { code: "invalid_input", reason } });
    expect(written(server)).toEqual(NOTHING_WRITTEN);
  });

  it("names every id that is no Book, the Target Book's too", async () => {
    expect(await run(shelf(), { targetId: 327, sourceIds: [1429, 998, 999] })).toEqual(noBook([998, 999]));
    expect(await run(shelf(), { targetId: 998, sourceIds: [1429] })).toEqual(noBook([998]));
  });

  it("is refused while more than one Library is served and the call names none (ADR-0026)", async () => {
    expect(await run(shelf({ two: true }), MERGE)).toMatchObject({
      ok: false,
      error: { code: "library_not_found", reason: "write_needs_library" },
    });
  });
});

describe("mergeBooks: the accepted merge", () => {
  it("leaves the Target Book with the Formats, Fields and cover, and the Source Books in the trash", async () => {
    const server = shelf();
    const result = await confirmed(server, { targetId: 327, sourceIds: [1429, 1500] });
    expect(result).toMatchObject({
      ok: true,
      value: {
        outcome: "merged",
        libraryId: "test-library",
        targetId: 327,
        sourceIds: [1429, 1500],
        link: link(327),
        steps: [
          { step: "format", format: "EPUB", sourceId: 1429 },
          { step: "format", format: "MOBI", sourceId: 1500 },
          { step: "fields", coverFrom: 1429 },
          { step: "trash", bookIds: [1429, 1500] },
        ],
      },
    });
    expect(await bookNow(server)).toMatchObject({
      title: "Emma",
      formats: ["PDF", "EPUB", "MOBI"],
      tags: ["Novel", "Classic"],
      publisher: "Penguin",
      rating: 4.5,
      series: { name: "Austen", index: 4 },
      identifiers: { isbn: "9780141439587" },
      comments: "<p>mine</p>\n\n<p>theirs</p>",
    });
    const moved = { libraryId: testLibrary.id, bookId: 327, format: "EPUB" };
    expect(await server.formatFile(moved, { endsAt: undefined })).toEqual({ ok: true, value: SOURCE_EPUB });
    expect(await server.cover(testLibrary.id, 327)).toEqual({ ok: true, value: SOURCE_COVER });
    expect(await left(server)).toEqual([327]);
    // the Fields and the cover in one write, the trash in another
    expect([server.writes.length, server.deletions]).toEqual([
      1,
      [{ libraryId: "test-library", bookIds: [1429, 1500] }],
    ]);
  });

  it("writes the Fields and leaves the Target Book's own cover alone", async () => {
    const server = shelf({ coverless: [] });
    const cover = { bytes: bytesOf("the cover of Book 327"), mimeType: "image/png" };
    await server.setFields({ libraryId: testLibrary.id, bookId: 327, changes: {}, cover });
    expect(await confirmed(server)).toMatchObject({
      ok: true,
      value: { outcome: "merged", steps: [{ step: "format" }, { step: "fields", coverFrom: null }, { step: "trash" }] },
    });
    expect((await bookNow(server))?.publisher).toBe("Penguin");
    expect(await server.cover(testLibrary.id, 327)).toEqual({ ok: true, value: cover });
  });

  it("only sends the Source Book to the trash when the Target Book has everything it has", async () => {
    const target = { publisher: "P", published: PREVIEWED, series: { name: "S", index: 1 }, rating: 5 };
    const source = { formats: ["PDF"], tags: ["Novel"], comments: "<p>mine</p>", identifiers: {} };
    const server = shelf({ target, source, coverless: [] });
    expect(await confirmed(server)).toMatchObject({
      ok: true,
      value: { outcome: "merged", steps: [{ step: "trash", bookIds: [1429] }] },
    });
    expect([server.formatUploads, server.writes, await left(server)]).toEqual([[], [], [327, 1500]]);
  });
});

describe("mergeBooks: the Confirmation", () => {
  it.each([
    ["the Source Book", { source: { lastModified: EDITED } }, 1429],
    ["the Target Book", { target: { lastModified: EDITED } }, 327],
  ])("is refused, with nothing written, when %s changed since the Preview", async (_, edit, id) => {
    const { confirmation } = await previewOf(shelf());
    const server = shelf(edit);
    expect(await run(server, { ...MERGE, confirmation: accepted(confirmation) })).toEqual(
      err({
        code: "confirmation_invalid",
        reason: "books_changed",
        changed: [id],
        gone: [],
        libraryId: "test-library",
      }),
    );
    expect(written(server)).toEqual(NOTHING_WRITTEN);
  });

  it("is refused when a Source Book is gone since the Preview, and names it", async () => {
    const server = shelf();
    const { confirmation } = await previewOf(server);
    await server.deleteBooks(testLibrary.id, [1429]);
    expect(await run(server, { ...MERGE, confirmation: accepted(confirmation) })).toMatchObject({
      ok: false,
      error: { code: "confirmation_invalid", reason: "books_changed", changed: [], gone: [1429] },
    });
  });

  it.each([
    ["another Target Book", { targetId: 1500, sourceIds: [1429] }],
    ["more Source Books", { targetId: 327, sourceIds: [1429, 1500] }],
  ])("is refused for %s than the Preview's", async (_, request) => {
    const server = shelf();
    const { confirmation } = await previewOf(server);
    expect(await run(server, { ...request, confirmation: accepted(confirmation) })).toEqual(
      err({ code: "confirmation_invalid", reason: "other_call" }),
    );
    expect(written(server)).toEqual(NOTHING_WRITTEN);
  });

  // The first Source Book that has a value gives it, so another order is another plan
  it("is refused for the same Source Books in another order", async () => {
    const server = shelf();
    const { confirmation } = await previewOf(server, { targetId: 327, sourceIds: [1429, 1500] });
    expect(
      await run(server, { targetId: 327, sourceIds: [1500, 1429], confirmation: accepted(confirmation) }),
    ).toMatchObject({ ok: false, error: { code: "confirmation_invalid", reason: "other_call" } });
  });

  it("changes nothing when the human declines", async () => {
    const server = shelf();
    const { confirmation } = await previewOf(server);
    expect(await run(server, { ...MERGE, confirmation: { token: confirmation, accepted: false } })).toEqual({
      ok: true,
      value: { outcome: "declined", libraryId: "test-library", targetId: 327, sourceIds: [1429], link: link(327) },
    });
    expect(written(server)).toEqual(NOTHING_WRITTEN);
  });
});

describe("mergeBooks: a step that fails", () => {
  const tooLarge: ContentServerError = { code: "upload_too_large", retryable: false, url, reason: "over the limit" };
  const refused: ContentServerError = { code: "write_access_denied", retryable: false, url, reason: "read-only" };
  const slow: ContentServerError = { code: "timeout", retryable: true, url, attempts: 3 };

  it("fails with nothing written when the first Format is refused, and leaves the Source Books in place", async () => {
    const server = shelf();
    server.failNext("addFormat", tooLarge);
    expect(await confirmed(server)).toEqual(err({ ...tooLarge, libraryId: "test-library" }));
    expect([server.writes, server.deletions, await left(server)]).toEqual([[], [], [327, 1429, 1500]]);
  });

  it("fails with nothing written when a Source Book's Format cannot be read", async () => {
    const server = shelf();
    server.failDownloadWith(slow);
    expect(await confirmed(server)).toEqual(err({ ...slow, libraryId: "test-library" }));
    expect(written(server)).toEqual(NOTHING_WRITTEN);
  });

  // #960: a read that failed wrote nothing, so no re-read follows it and it is never "may have landed"
  it("fails with nothing written, naming the Format, when a Source Book's file is gone", async () => {
    const server = shelf({ missingFiles: [formatFileKey(testLibrary.id, 1429, "EPUB")] });
    expect(await confirmed(server)).toEqual(
      err({
        code: "format_file_missing",
        retryable: false,
        url,
        bookId: 1429,
        format: "EPUB",
        libraryId: "test-library",
      }),
    );
    expect(written(server)).toEqual(NOTHING_WRITTEN);
  });

  it("reports a later Source file that is gone as the failed step, not as an unconfirmed one", async () => {
    const server = shelf({ missingFiles: [formatFileKey(testLibrary.id, 1500, "MOBI")] });
    const report = await confirmed(server, { targetId: 327, sourceIds: [1429, 1500] });
    expect(report).toMatchObject({
      ok: true,
      value: {
        outcome: "stopped",
        steps: [{ step: "format", format: "EPUB", sourceId: 1429 }],
        failed: {
          step: { step: "format", format: "MOBI", sourceId: 1500 },
          error: { code: "format_file_missing", bookId: 1500, format: "MOBI" },
        },
      },
    });
    expect(report.ok && "unconfirmed" in report.value).toBe(false);
  });

  it("stops before the Fields and the trash when a later Format fails, and lists the step done", async () => {
    const server = shelf();
    const request = { targetId: 327, sourceIds: [1429, 1500] };
    const { confirmation } = await previewOf(server, request);
    const failing = new SecondFormatFails(server, tooLarge);
    const ports = { ...portsOver(server), writes: failing };
    expect(await mergeBooks(ports, { ...request, confirmation: { token: confirmation, accepted: true } })).toEqual({
      ok: true,
      value: {
        outcome: "stopped",
        libraryId: "test-library",
        targetId: 327,
        sourceIds: [1429, 1500],
        link: link(327),
        steps: [{ step: "format", format: "EPUB", sourceId: 1429 }],
        failed: { step: { step: "format", format: "MOBI", sourceId: 1500 }, error: tooLarge },
        notRun: [expect.objectContaining({ step: "fields" }), { step: "trash", bookIds: [1429, 1500] }],
      },
    });
    expect([server.writes, server.deletions, await left(server)]).toEqual([[], [], [327, 1429, 1500]]);
  });

  it("leaves the Source Books out of the trash when the Fields fail", async () => {
    const server = shelf();
    server.failNext("setFields", refused);
    expect(await confirmed(server)).toMatchObject({
      ok: true,
      value: { outcome: "stopped", steps: [{ step: "format" }], failed: { step: { step: "fields" }, error: refused } },
    });
    expect([server.deletions, await left(server)]).toEqual([[], [327, 1429, 1500]]);
  });

  it("writes no Fields when the cover cannot be read", async () => {
    const server = shelf();
    server.failCoverWith(slow);
    expect(await confirmed(server)).toMatchObject({
      ok: true,
      value: { outcome: "stopped", failed: { step: { step: "fields" }, error: slow } },
    });
    expect([server.writes, server.deletions]).toEqual([[], []]);
  });

  it("reports the trash as the failed step when Calibre refuses it", async () => {
    const server = shelf();
    server.failNext("deleteBooks", refused);
    expect(await confirmed(server)).toMatchObject({
      ok: true,
      value: {
        outcome: "stopped",
        steps: [{ step: "format" }, { step: "fields" }],
        failed: { step: { step: "trash", bookIds: [1429] }, error: refused },
      },
    });
  });
});

describe("mergeBooks: a read that fails", () => {
  const slow: ContentServerError = { code: "timeout", retryable: true, url, attempts: 3 };
  const failure = err({ ...slow, libraryId: "test-library" });

  it.each<[string, (server: FakeContentServer) => void]>([
    ["the Books", (server) => server.failSummariesWith(slow)],
    ["whether a Book has a cover", (server) => server.failSearchWith(slow)],
    ["the Source Books' Annotations", (server) => server.failAnnotationsWith(slow)],
  ])("fails the Preview with the error of reading %s", async (_, fail) => {
    const server = shelf();
    fail(server);
    expect(await run(server, MERGE)).toEqual(failure);
  });

  // A failed cover search must not read as "no cover": a merge would then replace the Target Book's own
  it.each([
    ["the Target Book's", 327],
    ["a Source Book's", 1429],
  ])("fails the Preview when only %s cover search fails", async (_, id) => {
    const server = shelf();
    const search: FakeContentServer["search"] = (libraryId, query, page) =>
      query === withoutCoverQuery(id) ? Promise.resolve(err(slow)) : server.search(libraryId, query, page);
    const reads = {
      search,
      cover: () => server.cover(testLibrary.id, 1429),
      annotations: () => server.annotations(testLibrary.id, {}),
      formatFile: () =>
        server.formatFile({ libraryId: testLibrary.id, bookId: 1429, format: "EPUB" }, { endsAt: undefined }),
      bookSummaries: (libraryId: string, ids: readonly number[]) => server.bookSummaries(libraryId, ids),
      libraryInfo: () => server.libraryInfo(),
      dataFiles: (libraryId: string, bookId: number) => server.dataFiles(libraryId, bookId),
      dataFile: () => server.dataFile(testLibrary.id, 1429, "errata.txt"),
    };
    expect(await mergeBooks({ ...portsOver(server), server: reads }, MERGE)).toEqual(failure);
  });

  it.each<[string, (server: FakeContentServer) => void]>([
    ["the Books again", (server) => server.failSummariesWith(slow)],
    ["whether a Book has a cover", (server) => server.failSearchWith(slow)],
  ])("writes nothing when a confirmed merge cannot read %s", async (_, fail) => {
    const server = shelf();
    const { confirmation } = await previewOf(server);
    fail(server);
    expect(await run(server, { ...MERGE, confirmation: accepted(confirmation) })).toEqual(failure);
    expect(written(server)).toEqual(NOTHING_WRITTEN);
  });
});

/** The write port of `inner`, whose second Format is refused. */
class SecondFormatFails {
  #formats = 0;

  constructor(
    private readonly inner: FakeContentServer,
    private readonly error: ContentServerError,
  ) {}

  addFormat(call: AddFormatCall) {
    this.#formats += 1;
    return this.#formats === 2 ? Promise.resolve(err(this.error)) : this.inner.addFormat(call);
  }

  addDataFile(call: AddDataFileCall) {
    return this.inner.addDataFile(call);
  }

  setFields(call: SetFieldsCall) {
    return this.inner.setFields(call);
  }

  deleteBooks(libraryId: string, ids: readonly number[]) {
    return this.inner.deleteBooks(libraryId, ids);
  }
}
