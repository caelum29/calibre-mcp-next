// The outcome of calibre_add_books, one per file (#33): added (with the Fields this server set
// after Calibre stored worse ones; in a Folder import, flagged no_text when a scan), a duplicate or,
// in a Folder import, a same_file it did not upload, refused, or an Unconfirmed write. Builds the text the tool returns, opened by the
// folder's summary in a Folder import (ADR-0047). Pure.
import type { Book } from "../book/book.js";
import type { DuplicateMatch } from "../book/duplicate-check.js";
import type { FileProbe } from "../book/file-probe.js";
import { looksLikeRawFilename } from "../book/filename-guess.js";
import { isbnToWrite, isValidIsbn10 } from "../book/isbn.js";
import type { ExtractionError } from "../book-text/extraction-error.js";
import { UNTRUSTED_FENCE_LEGEND } from "../book-text/untrusted-fence.js";
import { describeContentServerError, type ContentServerError } from "../content-server/content-server-error.js";
import { folderLines, type FolderSummary, type PathNotAllowed } from "./add-folder.js";
import { nextCallsLine, pageLines, type FolderPage } from "./add-page.js";
import { declinedLine, previewLines, type FolderPreview } from "./add-preview.js";
import type { FieldChanges } from "./field-values.js";

/** Files per call: each one is read, searched for and uploaded in turn, inside the client's timeout. */
export const MAX_FILES = 20;

/** A file inside an Add root whose bytes cannot be read. */
export interface FileUnreadable {
  code: "file_unreadable";
  path: string;
  reason: "denied" | "too_large" | "read_failed";
}

/** Why a path cannot be read: outside every Add root, no regular file there, or a read that failed. */
export type PathRefusal = PathNotAllowed | { code: "file_not_found"; path: string } | FileUnreadable;

/** A file of a folder over Calibre's upload limit, refused by its size before it is read (ADR-0047). */
export interface OversizeFile {
  code: "upload_too_large";
  /** In bytes, as is the limit. */
  size: number;
  limit: number;
}

/** Why a file was not added: its path, its size, a damaged file, the duplicate check's read, or the upload. */
export type AddRefusal =
  | PathRefusal
  | OversizeFile
  | Extract<ExtractionError, { code: "file_corrupted" }>
  | ContentServerError;

/** A file Calibre added as a new Book. */
export interface AddedFile {
  outcome: "added";
  path: string;
  bookId: number;
  /** As stored after this server's fix; read from the file, so untrusted. */
  title: string;
  /** The Fields this server set after the upload, because Calibre stored worse ones. */
  fixed: string[];
  /** Part of the fix failed with this code (a read, a tag lookup or the write); `fixed` lists what was still set. */
  fixFailed?: ContentServerError["code"] | undefined;
  /** Folder mode only: a PDF whose first pages gave no text (a scan); added as it is (ADR-0047). */
  noText?: true;
}

/** A file not uploaded, because the Library (or this call) already holds the Book. */
export interface DuplicateFile {
  outcome: "duplicate";
  path: string;
  /** The title the check used; read from the file, so untrusted. */
  title: string;
  /** The Books it duplicates, ascending; empty when Calibre found one this server cannot name. */
  duplicateOf: number[];
  /** `calibre`: this server's check passed, and Calibre's own title+author check refused it. */
  reason: DuplicateMatch["reason"] | "calibre";
}

/** A file not added, and why. */
export interface RefusedFile {
  outcome: "refused";
  path: string;
  error: AddRefusal;
}

/** A file whose upload got no answer: it may or may not be in the Library (ADR-0025, ADR-0027). */
export interface UnconfirmedFile {
  outcome: "unconfirmed";
  path: string;
}

/** A folder's file not uploaded, because an earlier file of the folder holds the same bytes (ADR-0047). */
export interface SameFile {
  outcome: "same_file";
  path: string;
  /** The earlier file's path, relative to the folder. */
  sameAs: string;
}

/** What happened to one file. */
export type FileOutcome = AddedFile | DuplicateFile | RefusedFile | UnconfirmedFile | SameFile;

/**
 * The report of one call: its Library and one outcome per path, in the order given; in a Folder import,
 * paths relative to the folder, in path order, and the folder's summary.
 */
export interface AddBooksReport {
  libraryId: string;
  files: FileOutcome[];
  folder?: FolderSummary;
  /** In a Folder import: the next page's Cursor, or on the last page the run's totals. */
  page?: FolderPage;
  /** On the last page of a Folder import that added Books: the Calibre query that selects them. */
  checkQuery?: string;
  /** A folder over the limit with no Confirmation yet: what it holds; nothing was uploaded (#574). */
  preview?: FolderPreview;
  /** The human said no to the Preview; nothing was uploaded. */
  declined?: true;
}

/**
 * The ISBN the fix writes (ADR-0033): an ISBN-10 Calibre took from the embedded metadata as its
 * ISBN-13, else the probe's ISBN when Calibre stored none. Undefined when the stored one stays.
 */
function isbnFix(storedIsbn: string | undefined, probeIsbn: string | undefined): string | undefined {
  if (storedIsbn) return isValidIsbn10(storedIsbn) ? isbnToWrite(storedIsbn) : undefined;
  return probeIsbn === undefined ? undefined : isbnToWrite(probeIsbn);
}

/**
 * The Fields to set on a Book Calibre just added, where it stored worse metadata than the probe:
 * a title that is a raw file name, no ISBN when the probe found one, or an ISBN-10 (ADR-0033).
 * Empty when nothing is better.
 */
export function metadataFixes(stored: Book, probe: FileProbe): FieldChanges {
  const fixes: FieldChanges = {};
  const rawTitle = looksLikeRawFilename(stored.title, stored.authors);
  if (rawTitle && probe.title !== stored.title && !looksLikeRawFilename(probe.title)) fixes["title"] = probe.title;
  const isbn = isbnFix(stored.identifiers["isbn"], probe.isbn);
  // set-fields replaces the whole identifiers map, so the stored schemes go along.
  if (isbn !== undefined) fixes["identifiers"] = { ...stored.identifiers, isbn };
  return fixes;
}

const megabytes = (bytes: number): number => Math.ceil(bytes / (1024 * 1024));

const describeOversize = ({ size, limit }: OversizeFile): string =>
  `The file is ${megabytes(size)} MB, over Calibre's upload limit of ${megabytes(limit)} MB, so it was not read or ` +
  "uploaded. Ask the user to add it in Calibre itself.";

const GIVE_ACCESS = "Ask the user to give this server read access to it, or to add it in Calibre itself.";

const UNREADABLE: Record<FileUnreadable["reason"], string> = {
  denied: `This server may not read the file (no permission). ${GIVE_ACCESS}`,
  read_failed: `Reading the file failed. ${GIVE_ACCESS}`,
  // read access would not help: Node reads no file of this size in one piece
  too_large: "The file is too large for this server to read in one piece. Ask the user to add it in Calibre itself.",
};

/** What the model reads about one refusal: the cause and the next step. */
export function describeAddRefusal(error: AddRefusal): string {
  switch (error.code) {
    case "path_not_allowed": {
      const roots = error.roots.length > 0 ? error.roots.join(", ") : "none are set";
      return (
        `The path is outside the folders this server may add from: ${roots}. Move the file into one of them, ` +
        "or ask the user to add its folder to CALIBRE_MCP_ADD_ROOTS."
      );
    }
    case "file_not_found":
      return "No file is at this path. Check the path, then call again.";
    case "file_unreadable":
      return UNREADABLE[error.reason];
    case "file_corrupted":
      return `The file is damaged or is not the format its name says (${error.detail}), so it was not uploaded.`;
    case "upload_too_large":
      return "limit" in error ? describeOversize(error) : describeContentServerError(error);
    default:
      return describeContentServerError(error);
  }
}

// The over-limit upload can end as a dropped connection instead of a 413 (#31 live probe).
const UNCONFIRMED =
  "The Content Server sent no answer to the upload, so the file may or may not be in the Library; a file over " +
  "Calibre's upload limit ends this way too. Look for it with calibre_find_books before calling again for this file.";

const ALLOW_DUPLICATE = "To add it anyway, call again with allow_duplicate: true.";

const DUPLICATE_REASON: Record<DuplicateFile["reason"], string> = {
  isbn: "same isbn",
  title: "same title",
  calibre: "calibre: a Book with the same title and authors is in the Library",
};

/** The unconfirmed outcome's message, as the tool's structuredContent carries it too. */
export const describeUnconfirmedUpload = (): string => UNCONFIRMED;

function duplicateLine({ duplicateOf, reason }: DuplicateFile): string {
  const of = duplicateOf.length === 0 ? "" : ` of Book${duplicateOf.length === 1 ? "" : "s"} ${duplicateOf.join(", ")}`;
  return `duplicate${of} (${DUPLICATE_REASON[reason]}), not uploaded. ${ALLOW_DUPLICATE}`;
}

function addedLine(file: AddedFile): string {
  const noText = file.noText ? " no_text: its first pages gave no text (a scan)." : "";
  if (file.fixFailed !== undefined && file.fixed.length > 0) {
    return `added as Book ${file.bookId}; this server then set ${file.fixed.join(", ")}, but the rest of the fix failed [${file.fixFailed}].${noText}`;
  }
  if (file.fixFailed !== undefined) {
    return `added as Book ${file.bookId}; fixing its metadata failed [${file.fixFailed}], so it keeps what Calibre stored.${noText}`;
  }
  const fixed = file.fixed.length > 0 ? `; this server then set ${file.fixed.join(", ")}` : "";
  return `added as Book ${file.bookId}${fixed}.${noText}`;
}

function fileLine(file: FileOutcome): string {
  switch (file.outcome) {
    case "added":
      return addedLine(file);
    case "duplicate":
      return duplicateLine(file);
    case "refused":
      return `refused [${file.error.code}] ${describeAddRefusal(file.error)}`;
    case "unconfirmed":
      return `unconfirmed [write_unconfirmed] ${UNCONFIRMED}`;
    case "same_file":
      return `same_file: the same bytes as ${file.sameAs}, not uploaded.`;
  }
}

/** The text of a folder's Preview or of the human's no, which upload nothing; undefined for any other report. */
function askedLines({ libraryId, folder, preview, declined }: AddBooksReport): string[] | undefined {
  if (!folder) return undefined;
  if (preview) return [...folderLines(folder), ...previewLines(libraryId, { summary: folder, preview })];
  return declined ? [...folderLines(folder), declinedLine(folder)] : undefined;
}

const OUTCOMES: readonly FileOutcome["outcome"][] = ["added", "duplicate", "refused", "unconfirmed"];

/** The text of the report; `wrap` puts text read from a file inside the result's Untrusted fence. */
export function formatAddBooks(report: AddBooksReport, wrap: (text: string) => string): string {
  const asked = askedLines(report);
  if (asked) return asked.join("\n");
  const { files } = report;
  const counts = OUTCOMES.map((outcome) => `${files.filter((f) => f.outcome === outcome).length} ${outcome}`);
  // only a folder has a same_file, so the count is said when there is one
  const same = files.filter((f) => f.outcome === "same_file").length;
  if (same > 0) counts.push(`${same} same_file`);
  const lines = [
    ...(report.folder ? folderLines(report.folder) : []),
    `Library ${report.libraryId}: ${counts.join(", ")}, of ${files.length} file${files.length === 1 ? "" : "s"}.`,
    ...files.map((file) => `- ${file.path}: ${fileLine(file)}`),
  ];
  // Titles are read from the files, by this server or by Calibre: untrusted (#117).
  const titled = files.flatMap((file) => ("title" in file ? [`${file.path}: ${file.title}`] : []));
  if (titled.length > 0) {
    lines.push(`${UNTRUSTED_FENCE_LEGEND} Titles as read from the files:`, wrap(titled.join("\n")));
  }
  if (report.page) lines.push(...pageLines(report.page));
  if (report.checkQuery !== undefined) lines.push(nextCallsLine(report.libraryId, report.checkQuery));
  return lines.join("\n");
}
