// The ISBN eval (#236): the add path's ISBN scan run over every Book of one Library, each Book put in
// a bucket against its stored ISBN, compared as ISBN-13 (ADR-0033). The stored ISBN is not ground
// truth, so the buckets are for a human to review. Read ports only: the eval never writes to Calibre.
import { isAbsolute, relative, resolve, sep } from "node:path";
import { ISBN_SCAN_BOUND } from "../../src/app/add-books.js";
import type { ContentServer } from "../../src/app/ports/content-server.js";
import type { TextExtractor } from "../../src/app/ports/converters.js";
import type { Book } from "../../src/domain/book/book.js";
import { isbnInText } from "../../src/domain/book/file-probe.js";
import { isbnForms, isValidIsbn, toIsbn13 } from "../../src/domain/book/isbn.js";
import { chooseExtractFormat } from "../../src/domain/book-text/extract-format.js";
import { hasTextLayer } from "../../src/domain/book-text/text-layer.js";
import type { ContentServerError } from "../../src/domain/content-server/content-server-error.js";
import type { ErrorCode } from "../../src/domain/kernel/error-codes.js";
import { err, ok, type Result } from "../../src/domain/kernel/result.js";

/** What the eval reads through: the Content Server's reads and the text extractor, no write port. */
export interface IsbnEvalPorts {
  server: ContentServer;
  extractor: TextExtractor;
}

/** Which Library to read, and at most how many of its Books (a sample to time a run). */
export interface IsbnEvalRequest {
  libraryId: string;
  limit?: number | undefined;
  /** Called after each Book, for a progress line. */
  onProgress?: ((done: number, total: number) => void) | undefined;
}

/** Where a Book lands when its found ISBN is compared with its stored one. */
export type IsbnBucket =
  | "agree"
  | "disagreeStoredInText"
  | "disagreeStoredNotInText"
  | "foundNoneStored"
  | "storedNoneFound"
  | "neither"
  | "noText";

/** One Book's outcome. */
export interface BookIsbnEval {
  id: number;
  title: string;
  bucket: IsbnBucket;
  /** The `isbn` identifier as Calibre stores it. */
  stored?: string | undefined;
  /** The ISBN the scan found, as the scan gives it. */
  found?: string | undefined;
  /** For both `disagree` buckets: 80 characters each side of the found ISBN as printed. */
  context?: string | undefined;
  /** For `noText`: why the Book gave no text. */
  error?: ErrorCode | undefined;
}

/** The whole run: every Book's outcome, in Calibre's order, and the count per bucket. */
export interface IsbnEval {
  libraryId: string;
  books: BookIsbnEval[];
  counts: Record<IsbnBucket, number>;
}

/** Book ids asked of Calibre per search page. */
const PAGE_SIZE = 200;

/** The ids of the Library's Books in Calibre's order, at most `limit` of them. */
async function bookIds(
  server: ContentServer,
  libraryId: string,
  limit: number,
): Promise<Result<number[], ContentServerError>> {
  const ids: number[] = [];
  for (;;) {
    const page = await server.search(libraryId, "", {
      offset: ids.length,
      limit: Math.min(PAGE_SIZE, limit - ids.length),
    });
    if (!page.ok) return page;
    ids.push(...page.value.bookIds);
    if (page.value.bookIds.length === 0 || ids.length >= Math.min(limit, page.value.total)) return ok(ids);
  }
}

/** Run the add path's ISBN scan over the Books of one Library. */
export async function evaluateIsbns(
  ports: IsbnEvalPorts,
  request: IsbnEvalRequest,
): Promise<Result<IsbnEval, ContentServerError>> {
  const { libraryId, onProgress } = request;
  const ids = await bookIds(ports.server, libraryId, request.limit ?? Number.POSITIVE_INFINITY);
  if (!ids.ok) return ids;
  const books: BookIsbnEval[] = [];
  // One Book after another: a scan runs a converter process, and Calibre serves one download at a time anyway.
  for (const id of ids.value) {
    books.push(await evaluateBook(ports, libraryId, id));
    onProgress?.(books.length, ids.value.length);
  }
  return ok({ libraryId, books, counts: countsOf(books) });
}

/** One Book: its stored ISBN, the text of its best Format, and the ISBN the scan finds there. */
async function evaluateBook(ports: IsbnEvalPorts, libraryId: string, id: number): Promise<BookIsbnEval> {
  const book = await ports.server.book(libraryId, id);
  if (!book.ok) return { id, title: `#${id}`, bucket: "noText", error: book.error.code };
  // deleted between the listing and now: nothing to compare
  if (!book.value) return { id, title: `#${id}`, bucket: "noText", error: "book_not_found" };
  const named = { id, title: book.value.title, stored: storedIsbn(book.value) };
  const text = await scanText(ports, libraryId, book.value);
  if (!text.ok) return { ...named, bucket: "noText", error: text.error };
  return { ...named, ...compare(named.stored, text.value) };
}

/** The `isbn` identifier, unless blank. */
function storedIsbn(book: Book): string | undefined {
  const isbn = book.identifiers["isbn"]?.trim();
  return isbn === "" ? undefined : isbn;
}

/** The time one download gets, as calibre_find_isbn gives it. */
const DOWNLOAD_MS = 25_000;

/** The raw text the add path scans: the bounded extraction of one Format, failing as no text layer when it has none (#307). */
async function scanText(ports: IsbnEvalPorts, libraryId: string, book: Book): Promise<Result<string, ErrorCode>> {
  const format = chooseExtractFormat(book.formats);
  if (format === undefined) return err("no_extractable_format");
  const file = await ports.server.formatFile(
    { libraryId, bookId: book.id, format },
    { endsAt: Date.now() + DOWNLOAD_MS },
  );
  if (!file.ok) return err(file.error.code);
  const raw = await ports.extractor.extract({ format, bytes: file.value }, undefined, ISBN_SCAN_BOUND);
  if (!raw.ok) return err(raw.error.code);
  return hasTextLayer(format, raw.value.text) ? ok(raw.value.text) : err("no_text_layer");
}

/** The bucket of a Book with text, compared as ISBN-13 (ADR-0033). */
function compare(stored: string | undefined, text: string): Pick<BookIsbnEval, "bucket" | "found" | "context"> {
  const found = isbnInText(text);
  if (found === undefined) return { bucket: stored === undefined ? "neither" : "storedNoneFound" };
  if (stored === undefined) return { bucket: "foundNoneStored", found };
  if (toIsbn13(stored) === toIsbn13(found)) return { bucket: "agree", found };
  const bucket = printedIn(text, stored) ? "disagreeStoredInText" : "disagreeStoredNotInText";
  return { bucket, found, context: contextOf(text, found) };
}

/**
 * Whether the stored ISBN is printed in the text too, as ISBN-10 or ISBN-13 (#295). The buckets name
 * this check, not a verdict: printed usually means the page lists the print and ebook ISBNs and the
 * scan took another one, but a book often prints only one of them. A stored ISBN that fails its
 * checksum has no ISBN-13 to compare, so it never counts as printed.
 */
function printedIn(text: string, stored: string): boolean {
  return isValidIsbn(stored) && isbnForms(stored).some((form) => printedAt(text, form) !== undefined);
}

/** Characters of text kept each side of a disagreeing ISBN. */
const CONTEXT_CHARS = 80;

/** The first place `isbn` is printed, its digits perhaps split by hyphens or spaces. */
function printedAt(text: string, isbn: string): RegExpExecArray | undefined {
  // an ISBN is digits and maybe an X: nothing to escape; no digit either side, so not inside a longer run
  const digits = isbn.split("").join(String.raw`[\s-]*`);
  return new RegExp(String.raw`(?<![\dX])${digits}(?![\dX])`, "i").exec(text) ?? undefined;
}

/** The text around the first place `isbn` is printed. */
function contextOf(text: string, isbn: string): string | undefined {
  const printed = printedAt(text, isbn);
  if (!printed) return undefined;
  const end = printed.index + printed[0].length;
  return text.slice(Math.max(0, printed.index - CONTEXT_CHARS), end + CONTEXT_CHARS);
}

/** Every bucket, in the order the report and stdout list them, with its heading. */
const BUCKETS: [IsbnBucket, string][] = [
  ["agree", "agree"],
  ["disagreeStoredInText", "disagree, stored in text"],
  ["disagreeStoredNotInText", "disagree, stored not in text"],
  ["foundNoneStored", "found, none stored"],
  ["storedNoneFound", "stored, none found"],
  ["neither", "neither"],
  ["noText", "no text"],
];

/** How many Books landed in each bucket. */
function countsOf(books: readonly BookIsbnEval[]): Record<IsbnBucket, number> {
  const counts = {
    agree: 0,
    disagreeStoredInText: 0,
    disagreeStoredNotInText: 0,
    foundNoneStored: 0,
    storedNoneFound: 0,
    neither: 0,
    noText: 0,
  };
  for (const { bucket } of books) counts[bucket] += 1;
  return counts;
}

/** `out` made absolute against `cwd`, refused when it lies inside the repository (it holds Library titles). */
export function outPathOutside(out: string, where: { repoRoot: string; cwd: string }): Result<string, string> {
  const absolute = resolve(where.cwd, out);
  const inside = relative(where.repoRoot, absolute);
  // `..reports` is a folder inside; only `..` itself, or `../`, climbs out
  const outside = inside === ".." || inside.startsWith(`..${sep}`) || isAbsolute(inside);
  if (!outside) {
    return err(`${absolute} is inside the repository: the report holds Library titles and text, write it elsewhere`);
  }
  return ok(absolute);
}

/** One Markdown table row: a title's or a converter's line breaks and `|` would split it. */
function tableRow(cells: readonly (string | number)[]): string {
  const safe = cells.map((cell) =>
    String(cell)
      .replaceAll(/\s+/g, " ")
      .replaceAll("|", String.raw`\|`),
  );
  return `| ${safe.join(" | ")} |`;
}

/** An ISBN as the comparison sees it (ADR-0033), or an empty cell. */
function isbn13Cell(isbn: string | undefined): string {
  return isbn === undefined ? "" : toIsbn13(isbn);
}

/** The header and alignment rows of a bucket's table. */
const BOOK_TABLE_HEAD = ["| # | Title | Stored (ISBN-13) | Found (ISBN-13) | Note |", "|---:|---|---|---|---|"];

/** One row per Book: stored and found side by side, then why it gave no text or where its ISBN was printed. */
function bookRow(book: BookIsbnEval): string {
  const note = book.error ?? book.context ?? "";
  return tableRow([book.id, book.title, isbn13Cell(book.stored), isbn13Cell(book.found), note]);
}

/** A bucket's heading and its Books' table; an empty bucket keeps the heading only. */
function bucketSection(run: IsbnEval, [bucket, heading]: [IsbnBucket, string]): string[] {
  const books = run.books.filter((b) => b.bucket === bucket);
  const title = `## ${heading} (${run.counts[bucket]})`;
  return books.length === 0 ? [title, ""] : [title, "", ...BOOK_TABLE_HEAD, ...books.map(bookRow), ""];
}

/** The report file: the counts, then every Book in its bucket's table. */
export function renderReport(run: IsbnEval): string {
  const counts = BUCKETS.map(([bucket, heading]) => tableRow([heading, run.counts[bucket]]));
  const sections = BUCKETS.flatMap((entry) => bucketSection(run, entry));
  return [`# ISBN eval of ${run.libraryId}`, "", "| bucket | Books |", "|---|---:|", ...counts, "", ...sections].join(
    "\n",
  );
}

/** What stdout gets: one count per bucket, no titles. */
export function renderCounts(counts: Record<IsbnBucket, number>): string {
  return BUCKETS.map(([bucket, heading]) => `${heading}: ${counts[bucket]}\n`).join("");
}
