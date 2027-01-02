// Use-case seam: the edges of the no_text check (#459) its first tests leave open: the words of each
// verdict and of a page, failures that stop a run or do not, a Library that changes between two calls,
// and Cursors a call cannot continue.
import { describe, expect, it } from "vitest";
import { checkMetadata, type CheckMetadataRequest } from "../../src/app/check-metadata.js";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import type { ExtractionError } from "../../src/domain/book-text/extraction-error.js";
import type { Book } from "../../src/domain/book/book.js";
import type { ContentServerError } from "../../src/domain/content-server/content-server-error.js";
import { formatCheckRun } from "../../src/domain/curation/check-run-text.js";
import { NO_TEXT_START_MS, type MetadataCheckRun } from "../../src/domain/curation/check-run.js";
import { encodeCursor } from "../../src/domain/kernel/cursor.js";
import type { JsonValue } from "../../src/domain/kernel/json.js";
import { err, ok } from "../../src/domain/kernel/result.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { FakeTextExtractor } from "../fakes/fake-text-extractor.js";
import { ManualClock } from "../fakes/manual-clock.js";

const myBooks = aLibrary({ id: "My_Books", name: "My Books" });
const url = "http://localhost:8080";

const serving = (books: Book[]) =>
  new FakeContentServer({
    info: { libraries: [myBooks], defaultLibraryId: myBooks.id },
    books: { [myBooks.id]: books },
  });

/** One call over `server`; by default every file is a scan, as the fake's own files are short. */
function check(
  server: FakeContentServer,
  request: Partial<CheckMetadataRequest> = {},
  { extractor = new FakeTextExtractor(), clock = new ManualClock() } = {},
) {
  const libraries = createLibraryResolver({ server });
  const ports = { server, libraries, extractor, clock, settings: { writeEnabled: true } };
  const checks = request.cursor === undefined ? (["no_text"] as const) : undefined;
  return checkMetadata(ports, { limit: 50, checks, ...request });
}

async function run(...args: Parameters<typeof check>): Promise<MetadataCheckRun> {
  const result = await check(...args);
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return result.value;
}

const failing = (error: ExtractionError) => ({ extractor: new FakeTextExtractor(() => err(error)) });
const book = (id: number, format = "PDF") => aBook({ id, title: `Book ${id}`, formats: [format] });
const bookIds = ({ issues }: MetadataCheckRun) => issues.map((issue) => issue.bookId);

describe("no_text: what a line says", () => {
  const cannotTell = "Could not tell whether it has text: ";

  it.each<[string, string, ExtractionError]>([
    [
      "a converter that found no text layer",
      "The PDF has no text layer in its first 20 and last 10 pages: likely a scanned/image PDF (Calibre has no OCR).",
      { code: "no_text_layer", retryable: false, format: "pdf", reason: "" },
    ],
    [
      "a damaged file",
      `${cannotTell}the PDF looks damaged.`,
      { code: "file_corrupted", retryable: false, format: "pdf", detail: "x" },
    ],
    [
      "a failed conversion",
      `${cannotTell}converting the PDF to text failed.`,
      { code: "extraction_failed", retryable: false, format: "pdf", detail: "x" },
    ],
    [
      "a missing converter",
      `${cannotTell}reading a PDF needs pdftotext, which is not installed where this server runs.`,
      { code: "converter_missing", retryable: false, format: "pdf", converter: "pdftotext" },
    ],
  ])("names %s", async (_, message, error) => {
    expect((await run(serving([book(1)]), {}, failing(error))).issues[0]?.message).toBe(message);
  });

  it("does not call an empty EPUB a scan, and says a Book with no Format has none", async () => {
    const empty = new FakeTextExtractor(() => ok({ text: " \n", converter: "ebook-convert" }));
    const { issues } = await run(serving([book(1, "EPUB"), aBook({ id: 2, formats: [] })]), {}, { extractor: empty });
    expect(issues.map((issue) => issue.message)).toEqual([
      "The EPUB has no extractable text layer (image-only pages, or DRM/structure the converter can't read).",
      "The Book has no Format.",
    ]);
    expect(issues[0]?.fix.advice).toMatch(/OCR/);
  });

  it("says how far the run is, and to go on only while Books are left", async () => {
    const server = serving([book(1), book(2)]);
    const first = await run(server, { limit: 1 });
    expect(formatCheckRun(first).split("\n").slice(0, 4)).toEqual([
      "Read the metadata of 2 of 2 Books matched by the whole Library in Library My_Books: 1 issue so far.",
      "Counts: no_text 1.",
      "no_text: the text of 1 of 2 Books checked so far; could not tell for 0. Pass the cursor to go on.",
      "Showing 1 of 1 issue from offset 0:",
    ]);
    const last = await run(server, { limit: 1, cursor: first.nextCursor ?? "" });
    expect(formatCheckRun(last)).toContain("the text of 2 of 2 Books checked so far; could not tell for 0.\n");
  });
});

describe("no_text: failures", () => {
  it.each<[string, ContentServerError]>([
    ["timeout", { code: "timeout", retryable: true, url, attempts: 1 }],
    ["missing file", { code: "bad_response", retryable: false, url, status: 404 }],
  ])("goes on past a Book whose download fails with a %s", async (_, error) => {
    const server = serving([book(1), book(2)]);
    server.failDownloadWith(error);
    const result = await run(server);
    expect(result.issues.map((issue) => issue.message)).toEqual(
      [1, 2].map(() => "Could not tell whether it has text: Calibre did not give its PDF file."),
    );
    expect(result).toMatchObject({ total: 2, textProgress: { checked: 2, total: 2, unknown: 2 }, nextCursor: null });
  });

  it.each<[string, ContentServerError]>([
    ["login it lacks", { code: "login_required", retryable: false, url }],
    ["login Calibre refuses", { code: "login_refused", retryable: false, url, username: "reader" }],
  ])("stops the call at a %s", async (_, error) => {
    const server = serving([book(1), book(2)]);
    server.failDownloadWith(error);
    expect(await check(server)).toMatchObject({ ok: false, error: { ...error, libraryId: "My_Books" } });
    expect(server.downloads).toHaveLength(1);
  });

  it("stops the call at a Calibre that is too old, which every other Book would meet too (#962)", async () => {
    const server = serving([book(1), book(2)]);
    const tooOld = { code: "calibre_too_old", retryable: false, url, needed: "9.0" } as const;
    server.failDownloadWith(tooOld);
    expect(await check(server)).toMatchObject({ ok: false, error: { ...tooOld, libraryId: "My_Books" } });
    expect(server.downloads).toHaveLength(1);
  });

  it("stops the call when its conversion was cancelled", async () => {
    const aborted = { code: "conversion_aborted", retryable: true, format: "pdf" } as const;
    expect(await check(serving([book(1)]), {}, failing(aborted))).toMatchObject({ ok: false, error: aborted });
  });
});

describe("no_text: its Cursor", () => {
  it("still checks one Book when reading the Library took the call's time", async () => {
    const server = serving([book(1), book(2)]);
    const clock = new ManualClock();
    const summaries = server.bookSummaries.bind(server);
    server.bookSummaries = (...args) => {
      void clock.sleep(NO_TEXT_START_MS);
      return summaries(...args);
    };
    const result = await run(server, {}, { clock });
    expect(result.textProgress).toEqual({ checked: 1, total: 2, unknown: 0 });
  });

  it("carries what the calls before could not tell", async () => {
    const server = serving([book(1), book(2), book(3)]);
    server.failDownloadWith({ code: "timeout", retryable: true, url, attempts: 1 });
    const first = await run(server, { limit: 1 });
    server.recover();
    const second = await run(server, { limit: 1, cursor: first.nextCursor ?? "" });
    expect(second).toMatchObject({
      offset: 1,
      total: 2,
      counts: [{ check: "no_text", count: 1 }],
      textProgress: { checked: 2, total: 3, unknown: 1 },
    });
  });

  it("skips and repeats no Book when one before it was removed between two calls", async () => {
    const [one, two, three, four] = [book(1), book(2), book(3), book(4)];
    const first = await run(serving([one, two, three, four]), { limit: 2 });
    const second = await run(serving([two, three, four]), { limit: 2, cursor: first.nextCursor ?? "" });
    expect([bookIds(first), bookIds(second)]).toEqual([
      [1, 2],
      [3, 4],
    ]);
  });

  it("goes on with no_text when Books fail another check since", async () => {
    const isbn = { isbn: "9780132350884" };
    const [one, two] = [book(1), book(2)].map((b) => ({ ...b, identifiers: isbn }));
    if (!one || !two) throw new Error("no Books");
    const checks = ["no_isbn", "no_text"] as const;
    const first = await run(serving([one, two]), { checks, limit: 1 });
    // more issues now than the lines already shown, so the offset alone would go back to no_isbn
    const later = serving([one, two].map((b) => ({ ...b, identifiers: {} })));
    const second = await run(later, { limit: 1, cursor: first.nextCursor ?? "" });
    expect(second.issues.map(({ check: name, bookId }) => [name, bookId])).toEqual([["no_text", 2]]);
  });

  it("opens Books past limit while they list nothing", async () => {
    const texts = new FakeTextExtractor(() => ok({ text: "A page of text. ".repeat(20), converter: "pdftotext" }));
    const result = await run(serving([book(1), book(2), book(3)]), { limit: 1 }, { extractor: texts });
    expect(result).toMatchObject({ issues: [], textProgress: { checked: 3, total: 3 }, nextCursor: null });
  });

  it("ends at once in a selection with no Books", async () => {
    const result = await run(serving([]));
    expect(result).toMatchObject({ issues: [], textProgress: { checked: 0, total: 0, unknown: 0 }, nextCursor: null });
  });

  it.each<[string, JsonValue]>([
    ["too few numbers", [1, 2]],
    ["no numbers", []],
    ["words", ["1", "2", "3"]],
    ["a word among numbers", [1, "2", 3]],
    ["no list", 7],
  ])("refuses one whose position holds %s", async (_, t) => {
    const cursor = encodeCursor("calibre_check_metadata", { l: myBooks.id, q: "", b: [], c: ["no_text"], o: 0, t });
    expect(await check(serving([book(1)]), { cursor })).toEqual({
      ok: false,
      error: { code: "invalid_cursor", reason: "unreadable" },
    });
  });
});
