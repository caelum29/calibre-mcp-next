// Use-case seam: the opt-in no_text check of calibre_check_metadata over FakeContentServer and a fake
// converter (#459): which Books it lists, what it downloads, a text it could not read told apart from
// no text, and the batches a Cursor continues, bounded by count, by limit and by time.
import { describe, expect, it } from "vitest";
import { checkMetadata, type CheckMetadataRequest } from "../../src/app/check-metadata.js";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import type { Book } from "../../src/domain/book/book.js";
import { NO_TEXT_BATCH, NO_TEXT_START_MS, type MetadataCheckRun } from "../../src/domain/curation/check-run.js";
import { err, ok } from "../../src/domain/kernel/result.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer, formatFileKey } from "../fakes/fake-content-server.js";
import { FakeTextExtractor } from "../fakes/fake-text-extractor.js";
import { ManualClock } from "../fakes/manual-clock.js";

const myBooks = aLibrary({ id: "My_Books", name: "My Books" });
/** More than the 200 characters below which a PDF's text is a scan's leftovers (#307). */
const PAGE_OF_TEXT = "It is a truth universally acknowledged. ".repeat(10);

type Request = Partial<CheckMetadataRequest>;

/** A Library of these Books, each file holding a page of text unless `texts` gives its Book another. */
function world(
  books: Book[],
  { texts = {}, extractor = new FakeTextExtractor(), clock = new ManualClock(), missingFiles }: WorldOptions = {},
) {
  const files = books.flatMap((book) =>
    book.formats.map((format) => {
      const text = new TextEncoder().encode(texts[book.id] ?? PAGE_OF_TEXT);
      return [formatFileKey(myBooks.id, book.id, format), text] as const;
    }),
  );
  const server = new FakeContentServer({
    ...(missingFiles && { missingFiles }),
    info: { libraries: [myBooks], defaultLibraryId: myBooks.id },
    books: { [myBooks.id]: books },
    files: Object.fromEntries(files),
  });
  const libraries = createLibraryResolver({ server });
  const ports = { server, libraries, extractor, clock, settings: { writeEnabled: true } };
  const attempt = (request: Request) => checkMetadata(ports, { limit: 50, ...request });
  const run = async (request: Request = { checks: ["no_text"] }): Promise<MetadataCheckRun> => {
    const result = await attempt(request);
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    return result.value;
  };
  /** Every page of a run, following each Cursor; stops a run that never ends. */
  const walk = async (request: Request): Promise<MetadataCheckRun[]> => {
    const pages = [await run(request)];
    for (let cursor = pages[0]?.nextCursor; cursor; cursor = pages.at(-1)?.nextCursor) {
      if (pages.length > 100) throw new Error("the run does not end");
      pages.push(await run({ limit: request.limit ?? 50, cursor }));
    }
    return pages;
  };
  return { server, extractor, attempt, run, walk };
}

interface WorldOptions {
  texts?: Record<number, string>;
  extractor?: FakeTextExtractor;
  clock?: ManualClock;
  /** Formats whose file is gone from the disk (#960). */
  missingFiles?: string[];
}

const pdf = (id: number, over: Partial<Book> = {}) => aBook({ id, title: `Book ${id}`, formats: ["PDF"], ...over });
const pdfs = (count: number) => Array.from({ length: count }, (_, i) => pdf(i + 1));
const keyOf = (id: number, format = "pdf") => formatFileKey(myBooks.id, id, format);
const linesOf = (pages: MetadataCheckRun[]) =>
  pages.flatMap((page) => page.issues.map(({ check, bookId }) => `${check} ${bookId}`));

describe("checkMetadata: no_text is opt-in (#459)", () => {
  it("runs without it, and downloads no Format, unless checks names it", async () => {
    const { server, extractor, run } = world([pdf(1), pdf(2, { formats: ["DJVU"] })], { texts: { 1: "" } });
    const result = await run({});
    expect(result.checks).not.toContain("no_text");
    expect(result.issues.map((issue) => issue.check)).not.toContain("no_text");
    expect(result.textProgress).toBeUndefined();
    expect(server.downloads).toEqual([]);
    expect(extractor.calls).toEqual([]);
  });
});

describe("checkMetadata: the Books no_text lists", () => {
  it("lists a Book with no Format this server can convert, naming its Formats, without a download", async () => {
    const { server, run } = world([pdf(1, { formats: ["DJVU", "CBZ"] }), pdf(2, { formats: [] })]);
    const result = await run();
    expect(result.checks).toEqual(["no_text"]);
    expect(result.issues).toMatchObject([
      { bookId: 1, title: "Book 1", check: "no_text", severity: "warn", fix: { tool: null, changes: null } },
      { bookId: 2, check: "no_text", severity: "warn" },
    ]);
    expect(result.issues[0]?.message).toContain("DJVU, CBZ");
    expect(result.counts).toEqual([{ check: "no_text", count: 2 }]);
    expect(server.downloads).toEqual([]);
  });

  it("lists a PDF without a text layer and not one with text, read with the add path's bound", async () => {
    const { server, extractor, run } = world([pdf(1), pdf(2)], { texts: { 2: "Cover title" } });
    const result = await run();
    expect(result.issues.map((issue) => issue.bookId)).toEqual([2]);
    expect(result.issues[0]).toMatchObject({ check: "no_text", severity: "warn" });
    expect(result.issues[0]?.message).toMatch(/PDF has no text layer/);
    expect(result.textProgress).toEqual({ checked: 2, total: 2, unknown: 0 });
    expect(server.downloads).toEqual([keyOf(1), keyOf(2)]);
    const bound = { pages: { first: 20, last: 10 }, timeoutMs: 30_000 };
    expect(extractor.bounds).toEqual([bound, bound]);
  });

  it("downloads only the Format the text extraction chooses", async () => {
    const { server, run } = world([pdf(1, { formats: ["DJVU", "PDF", "EPUB"] })]);
    expect((await run()).issues).toEqual([]);
    expect(server.downloads).toEqual([keyOf(1, "epub")]);
  });

  it("lists an extraction out of time as could not tell, not as no text", async () => {
    const extractor = new FakeTextExtractor(() =>
      err({ code: "conversion_timeout", retryable: true, format: "pdf", seconds: 30 }),
    );
    const result = await world([pdf(1)], { extractor }).run();
    expect(result.issues).toMatchObject([{ bookId: 1, check: "no_text", severity: "info" }]);
    expect(result.issues[0]?.message).toMatch(/^Could not tell/);
    expect(result.issues[0]?.message).toContain("30 s");
    expect(result.counts).toEqual([{ check: "no_text", count: 0 }]);
    expect(result.textProgress).toEqual({ checked: 1, total: 1, unknown: 1 });
  });

  it("lists a file it could not read as could not tell, and goes on with the next Book", async () => {
    const extractor = new FakeTextExtractor((file) =>
      file.format === "epub"
        ? err({ code: "file_encrypted", retryable: false, format: "epub" })
        : ok({ text: "", converter: "pdftotext" }),
    );
    const result = await world([pdf(1, { formats: ["EPUB"] }), pdf(2)], { extractor }).run();
    expect(result.issues).toMatchObject([
      { bookId: 1, severity: "info" },
      { bookId: 2, severity: "warn" },
    ]);
    expect(result.issues[0]?.message).toMatch(/^Could not tell.*encrypted/);
    expect(result.textProgress).toEqual({ checked: 2, total: 2, unknown: 1 });
  });

  it("fails the call when the Content Server is gone, so the same Cursor can be tried again", async () => {
    const { server, attempt } = world([pdf(1)]);
    const unreachable = { code: "unreachable", retryable: true, url: "http://localhost:8080" } as const;
    server.failDownloadWith(unreachable);
    expect(await attempt({ checks: ["no_text"] })).toMatchObject({ ok: false, error: unreachable });
  });
});

describe("checkMetadata: no_text of a Book whose file is gone (#960)", () => {
  it("counts it as could not tell and goes on to the next Book", async () => {
    const { run } = world([pdf(1), pdf(2)], {
      texts: { 2: "" },
      missingFiles: [formatFileKey(myBooks.id, 1, "PDF")],
    });
    const result = await run();
    expect(result.textProgress).toEqual({ checked: 2, total: 2, unknown: 1 });
    expect(result.issues.map((issue) => [issue.bookId, issue.severity])).toEqual([
      [1, "info"],
      [2, "warn"],
    ]);
  });
});

describe("checkMetadata: the batches of no_text", () => {
  it("checks a batch of Books per call and continues by Cursor, no Book repeated or skipped", async () => {
    const count = 2 * NO_TEXT_BATCH + 3;
    // Books 1 and the last have no text: pages between them list nothing and still continue
    const { server, walk } = world(pdfs(count).toReversed(), { texts: { 1: "", [count]: "" } });
    const pages = await walk({ checks: ["no_text"] });
    expect(server.downloads).toEqual(pdfs(count).map((book) => keyOf(book.id)));
    expect(pages.map((page) => page.textProgress)).toEqual([
      { checked: NO_TEXT_BATCH, total: count, unknown: 0 },
      { checked: 2 * NO_TEXT_BATCH, total: count, unknown: 0 },
      { checked: count, total: count, unknown: 0 },
    ]);
    expect(linesOf(pages)).toEqual(["no_text 1", `no_text ${count}`]);
    expect(pages.map((page) => page.counts)).toEqual([1, 1, 2].map((found) => [{ check: "no_text", count: found }]));
    expect(pages.map((page) => [page.offset, page.total])).toEqual([
      [0, 1],
      [1, 1],
      [1, 2],
    ]);
  });

  it("checks no more Books than limit, so a page never holds more lines than it", async () => {
    const { walk } = world(pdfs(5), { texts: { 1: "", 2: "", 3: "", 4: "", 5: "" } });
    const pages = await walk({ checks: ["no_text"], limit: 2 });
    expect(pages.map((page) => page.issues.map((issue) => issue.bookId))).toEqual([[1, 2], [3, 4], [5]]);
  });

  it("starts no further Book once the call's time is spent, always one, and continues with the next", async () => {
    const clock = new ManualClock();
    const extractor = new FakeTextExtractor(() => {
      void clock.sleep(NO_TEXT_START_MS / 2);
      return ok({ text: "", converter: "pdftotext" });
    });
    const pages = await world(pdfs(3), { extractor, clock }).walk({ checks: ["no_text"] });
    expect(pages.map((page) => page.issues.map((issue) => issue.bookId))).toEqual([[1, 2], [3]]);
  });

  it("lists the issues of the other checks first, then the Books without text", async () => {
    const books = pdfs(3);
    const { server, walk } = world(books, { texts: { 2: "" } });
    const pages = await walk({ checks: ["no_text", "no_isbn"], limit: 2 });
    expect(linesOf(pages)).toEqual(["no_isbn 1", "no_isbn 2", "no_isbn 3", "no_text 2"]);
    expect(pages[0]?.textProgress).toEqual({ checked: 0, total: 3, unknown: 0 });
    expect(pages[0]?.checks).toEqual(["no_isbn", "no_text"]);
    expect(pages.at(-1)?.counts).toEqual([
      { check: "no_isbn", count: 3 },
      { check: "no_text", count: 1 },
    ]);
    expect(server.downloads).toEqual(books.map((book) => keyOf(book.id)));
  });

  it("refuses its Cursor with other checks", async () => {
    const { attempt, run } = world(pdfs(NO_TEXT_BATCH + 1));
    const { nextCursor } = await run();
    expect(nextCursor).toEqual(expect.any(String));
    expect(await attempt({ cursor: nextCursor ?? "", checks: ["no_isbn"] })).toEqual({
      ok: false,
      error: { code: "invalid_cursor", reason: "other_run" },
    });
  });
});
