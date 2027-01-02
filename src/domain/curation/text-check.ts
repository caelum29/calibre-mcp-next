// The no_text Metadata check (#459): which Books have no text, so the owner knows which need OCR. It
// reads the Format the text extraction would choose with the add path's bound, a batch of Books per
// call, and tells a file it could not read apart from one without text. Pure: the use-case hands in the reads.
import { ISBN_SCAN_BOUND } from "../book/file-probe.js";
import type { BookSummaryRecord } from "../book/book.js";
import { chooseExtractFormat, noTextReason } from "../book-text/extract-format.js";
import { isExtractionError, type ConversionAborted, type ExtractionError } from "../book-text/extraction-error.js";
import { causeOfFailure } from "../book-text/failure-cause.js";
import { readFormatText, type FormatTextReads } from "../book-text/format-text.js";
import type { ContentServerError } from "../content-server/content-server-error.js";
import { err, ok, type Result } from "../kernel/result.js";
import { NO_TEXT_BATCH } from "./check-run.js";
import type { TextPosition } from "./check-cursor.js";
import { adviceOnly, issueOf } from "./checks/rule.js";
import type { MetadataIssue } from "./metadata-check.js";

/** What the check reads of a Book before it opens a file. */
type TextBook = Pick<BookSummaryRecord, "id" | "title" | "formats">;

/** How the check reads one Book: a Format's file, and its text within the add path's bound. */
export type TextReads = (bookId: number) => FormatTextReads<{ text: string }>;

/** A failure that is not about one Book, so the call fails and its Cursor can be tried again. */
export type TextRunStopped = ContentServerError | ConversionAborted;

/** What one call checks: a batch of the Books after its position, until it has `limit` lines or `mayStart` says there is no time. */
export interface TextBatch {
  /** Where the call before ended; undefined on the first one. */
  from: TextPosition | undefined;
  limit: number;
  mayStart: () => boolean;
}

/** One checked batch: its lines, where it ended and whether Books are left. */
export interface TextPage {
  issues: MetadataIssue[];
  position: TextPosition;
  /** Books whose text was checked, the calls before included. */
  checked: number;
  left: boolean;
}

/** `unknown`: the text could not be read, which is not the same as having none. */
type Verdict = { kind: "text" } | { kind: "no_text" | "unknown"; message: string };

const TEXT: Verdict = { kind: "text" };
const noText = (message: string): Verdict => ({ kind: "no_text", message });
const unknown = (why: string): Verdict => ({ kind: "unknown", message: `Could not tell whether it has text: ${why}.` });

const NO_TEXT_FIX = adviceOnly(
  "Add a Format with text: an EPUB, or the PDF after OCR in another program (Calibre has none).",
);
const UNKNOWN_FIX = adviceOnly("Open the file in Calibre to see, or check this Book again with book_ids.");

/** Checks the next batch of `books`, in book id order. */
export async function checkTexts(
  books: readonly TextBook[],
  { from, limit, mayStart }: TextBatch,
  reads: TextReads,
): Promise<Result<TextPage, TextRunStopped>> {
  const position = from ?? { after: -1, noText: 0, unknown: 0 };
  const byId = books.toSorted((a, b) => a.id - b.id);
  // by id, not by offset: a Book added or removed between two calls makes no other one repeat or drop out
  const waiting = byId.filter((book) => book.id > position.after);
  const issues: MetadataIssue[] = [];
  const next = { ...position };
  let taken = 0;
  for (const book of waiting.slice(0, NO_TEXT_BATCH)) {
    // always one, so a slow Library still moves on
    if (issues.length === limit || (taken > 0 && !mayStart())) break;
    const verdict = await verdictOn(book, reads);
    if (!verdict.ok) return verdict;
    taken += 1;
    next.after = book.id;
    if (verdict.value.kind === "text") continue;
    if (verdict.value.kind === "no_text") next.noText += 1;
    else next.unknown += 1;
    issues.push(textIssue(book, verdict.value));
  }
  const checked = byId.length - waiting.length + taken;
  return ok({ issues, position: next, checked, left: taken < waiting.length });
}

function textIssue(book: TextBook, { kind, message }: Exclude<Verdict, { kind: "text" }>): MetadataIssue {
  return kind === "no_text"
    ? issueOf(book, "no_text", { message, fix: NO_TEXT_FIX })
    : issueOf(book, "no_text", { message, fix: UNKNOWN_FIX, severity: "info" });
}

async function verdictOn(book: TextBook, reads: TextReads): Promise<Result<Verdict, TextRunStopped>> {
  const formats = book.formats ?? [];
  const format = chooseExtractFormat(formats);
  if (format === undefined) {
    return ok(
      noText(
        formats.length === 0
          ? "The Book has no Format."
          : `This server can read text from none of its Formats: ${formats.join(", ")}.`,
      ),
    );
  }
  const extracted = await readFormatText(format, reads(book.id));
  if (extracted.ok) return ok(TEXT);
  const { error } = extracted;
  if (isExtractionError(error)) {
    return error.code === "conversion_aborted" ? err(error) : ok(verdictOfFailure(format, error));
  }
  // Every other Book would meet a failure of the Content Server too. An unclear one may be this Book's alone: stopping
  // at it, such as at the timeout of one huge file, would stop each new try of the run at the same Book.
  return causeOfFailure(error) === "content_server"
    ? err(error)
    : ok(unknown(`Calibre did not give its ${format.toUpperCase()} file`));
}

function noTextMessage(format: string): string {
  const reason = noTextReason(format);
  if (format !== "pdf") return `${reason.charAt(0).toUpperCase()}${reason.slice(1)}.`;
  const { first, last } = ISBN_SCAN_BOUND.pages;
  return `The PDF has no text layer in its first ${first} and last ${last} pages: ${reason}.`;
}

function verdictOfFailure(format: string, error: Exclude<ExtractionError, ConversionAborted>): Verdict {
  const file = format.toUpperCase();
  switch (error.code) {
    case "no_text_layer":
      return noText(noTextMessage(format));
    case "conversion_timeout":
      return unknown(`reading the ${file} took longer than ${error.seconds} s`);
    case "file_encrypted":
      return unknown(`the ${file} is encrypted or DRM-locked`);
    case "file_corrupted":
      return unknown(`the ${file} looks damaged`);
    case "converter_missing":
      return unknown(`reading a ${file} needs ${error.converter}, which is not installed where this server runs`);
    case "no_extractable_format":
    case "extraction_failed":
      return unknown(`converting the ${file} to text failed`);
  }
}
