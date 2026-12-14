// The pages of a Folder import (ADR-0047, #572): which files a page takes before the client's tool
// timeout, which are too big for Calibre to take, what the page says about its run (the next page's
// Cursor, or the whole folder's totals) and the text of that. Pure: the use-case reads the clock and adds the files.
import { decodeAddCursor, encodeAddCursor, type AddPosition, type RunTotals } from "./add-cursor.js";
import type { AddBooksReport, FileOutcome } from "./add-books.js";
import { byCodeUnits, type AddMode, type FolderFile, type FolderListing, type FolderSummary } from "./add-folder.js";
import { isInvalidCursor, type InvalidCursor } from "../kernel/cursor.js";
import { err, ok, type Result } from "../kernel/result.js";

/** No file of a page is started once this much of the call has passed: the client gives a tool 60 s. */
export const PAGE_MS = 40_000;

/** Files one page takes at most, however fast they go: a folder of tiny files makes no huge result. */
export const MAX_PAGE_FILES = 50;

/** Calibre's default upload limit (`max_request_body_size`, 500 MB); a bigger file is never read. */
export const MAX_UPLOAD_BYTES = 500 * 1024 * 1024;

/** What a page of a Folder import says about its run: the next page's Cursor, or the run's totals. */
export type FolderPage = { nextCursor: string } | { totals: RunTotals; unconfirmed: string[] };

/** The folder a call walks and, when a Cursor continues it, where the pages before left off. */
export interface FolderRun {
  folder: string;
  before?: AddPosition;
}

/** The run of a folder call: a new one, or the one its Cursor holds. */
export function folderRunOf(mode: Exclude<AddMode, { kind: "paths" }>): Result<FolderRun, InvalidCursor> {
  if (mode.kind === "folder") return ok({ folder: mode.folder });
  const before = decodeAddCursor(mode.cursor);
  if (isInvalidCursor(before)) return err(before);
  return ok({ folder: mode.folder ?? before.folder, before });
}

/** The files still to do: those after `after` in path order. */
export function filesAfter(files: readonly FolderFile[], after: string | undefined): readonly FolderFile[] {
  return after === undefined ? files : files.filter((file) => byCodeUnits(file.relativePath, after) > 0);
}

/** Whether a page starts another file: always its first, no further one once {@link PAGE_MS} have passed or {@link MAX_PAGE_FILES} were taken. */
export const startsFile = (taken: number, elapsedMs: number): boolean =>
  taken === 0 || (elapsedMs < PAGE_MS && taken < MAX_PAGE_FILES);

/** The refusal of a file over the upload limit, judged by its size before it is read; undefined when it fits. */
export function oversizeRefusal({ path, size }: FolderFile): FileOutcome | undefined {
  if (size <= MAX_UPLOAD_BYTES) return undefined;
  return { outcome: "refused", path, error: { code: "upload_too_large", size, limit: MAX_UPLOAD_BYTES } };
}

/** The totals of the pages before, with this page's outcomes added. */
function totalsWith(before: RunTotals | undefined, files: readonly FileOutcome[]): RunTotals {
  const totals: RunTotals = { added: 0, duplicate: 0, refused: 0, unconfirmed: 0, noText: 0, ...before };
  for (const file of files) {
    if (file.outcome === "same_file") totals.sameFile = (totals.sameFile ?? 0) + 1;
    else totals[file.outcome] += 1;
    if (file.outcome === "added" && file.noText) totals.noText += 1;
  }
  return totals;
}

/** One finished page of a folder call, before it is reported. */
export interface DonePage {
  libraryId: string;
  run: FolderRun;
  listing: FolderListing;
  files: FileOutcome[];
  /** Files of the folder left for later pages. */
  left: number;
  allowDuplicate: boolean;
  tagsFromFolders?: boolean;
  /** The Confirmation the next page's Cursor carries, renewed; absent when the folder asked nothing. */
  confirmation?: string | undefined;
}

/** The id of the first Book the run added, on this page or one before; undefined while it added none. */
function firstAddedOf({ run, files }: DonePage): number | undefined {
  return run.before?.firstAdded ?? files.flatMap((file) => (file.outcome === "added" ? [file.bookId] : []))[0];
}

/** The next page's Cursor, or on the last page the totals and unconfirmed files of every page. */
function pageOf(done: DonePage, firstAdded: number | undefined): FolderPage {
  const { libraryId, run, listing, files, left, allowDuplicate, confirmation } = done;
  const totals = totalsWith(run.before?.totals, files);
  const unconfirmed = [
    ...(run.before?.unconfirmed ?? []),
    ...files.flatMap((file) => (file.outcome === "unconfirmed" ? [file.path] : [])),
  ];
  const last = files.at(-1);
  if (left === 0 || !last) return { totals, unconfirmed };
  const position: AddPosition = {
    libraryId,
    folder: listing.realPath,
    after: last.path,
    totals,
    unconfirmed,
    allowDuplicate,
  };
  if (confirmation !== undefined) position.confirmation = confirmation;
  if (firstAdded !== undefined) position.firstAdded = firstAdded;
  if (done.tagsFromFolders) position.tagsFromFolders = true;
  return { nextCursor: encodeAddCursor(position) };
}

/** The report of one page of a folder: its files, the folder's summary and where the run stands. */
export function folderReport(done: DonePage): AddBooksReport {
  const { libraryId, run, listing, files } = done;
  const { noText } = totalsWith(undefined, files);
  const folder = folderSummaryOf(run, listing, noText);
  // a folder with nothing to add and no pages before has nothing to total
  if (!run.before && listing.files.length === 0) return { libraryId, files, folder };
  const firstAdded = firstAddedOf(done);
  const page = pageOf(done, firstAdded);
  const report = { libraryId, files, folder, page };
  // only a finished run has a next call, and only one that added a Book
  if ("nextCursor" in page || firstAdded === undefined) return report;
  // #570: Calibre takes id:>=N; the run's Books are the ones from its first id on
  return { ...report, checkQuery: `id:>=${firstAdded}` };
}

/** What a folder call reports of its folder: the path as given, its files, what was skipped, no_text. */
export function folderSummaryOf(run: FolderRun, listing: FolderListing, noText = 0): FolderSummary {
  return { path: run.folder, files: listing.files.length, skipped: listing.skipped, noText };
}

/** The lines that close the text of a folder page. */
export function pageLines(page: FolderPage): string[] {
  if ("nextCursor" in page) {
    return [
      `Not the last page: files of the folder are left. To add them, call calibre_add_books again with cursor: ${page.nextCursor}`,
    ];
  }
  const { added, duplicate, refused, unconfirmed, noText, sameFile } = page.totals;
  const same = sameFile === undefined ? "" : `${sameFile} same_file, `;
  const lines = [
    `Last page: the folder is done. All its pages: ${added} added, ${duplicate} duplicate, ${refused} refused, ` +
      `${unconfirmed} unconfirmed, ${same}${noText} no_text.`,
  ];
  if (page.unconfirmed.length === 0) return lines;
  return [
    ...lines,
    "Unconfirmed, not failed: each may or may not be in the Library. Look for it with calibre_find_books before adding it again:",
    ...page.unconfirmed.map((path) => `- ${path}`),
  ];
}

/** The line that closes a finished Folder import: the Curation calls over the Books it added (ADR-0047). */
export const nextCallsLine = (libraryId: string, query: string): string =>
  `Next: calibre_check_metadata with library_id ${libraryId} and query "${query}" checks the metadata of the new ` +
  "Books and lists each problem with its fix; then calibre_find_duplicates with the same library_id and query " +
  "finds duplicate books among them, against the whole Library.";
