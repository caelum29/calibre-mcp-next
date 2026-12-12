// The pages of a Folder import (ADR-0047, #572): which files a page takes before the client's tool
// timeout, which are too big for Calibre to take, what the page says about its run (the next page's
// Cursor, or the whole folder's totals) and the text of that. Pure: the time comes from the caller.
import { decodeAddCursor, encodeAddCursor, type AddPosition, type RunTotals } from "./add-cursor.js";
import type { AddBooksReport, FileOutcome } from "./add-books.js";
import { byCodeUnits, type AddMode, type FolderFile, type FolderListing } from "./add-folder.js";
import { isInvalidCursor, type InvalidCursor } from "../kernel/cursor.js";
import { err, ok, type Result } from "../kernel/result.js";

/** No file of a page is started once this much of the call has passed: the client gives a tool 60 s. */
export const PAGE_MS = 40_000;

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

/** How a page takes files: when its call started, the time now, and how one file is added. */
export interface PageClock {
  startedAt: number;
  now: () => number;
  add: (path: string) => Promise<FileOutcome>;
}

/**
 * The outcomes of one page, by path relative to the folder: files in turn until {@link PAGE_MS} have
 * passed, always at least one. A file over the upload limit is refused by its size, unread.
 */
export async function takePage(
  files: readonly FolderFile[],
  { startedAt, now, add }: PageClock,
): Promise<FileOutcome[]> {
  const taken: FileOutcome[] = [];
  for (const { path, relativePath, size } of files) {
    if (taken.length > 0 && now() - startedAt >= PAGE_MS) break;
    const outcome: FileOutcome =
      size > MAX_UPLOAD_BYTES
        ? { outcome: "refused", path, error: { code: "upload_too_large", size, limit: MAX_UPLOAD_BYTES } }
        : await add(path);
    taken.push({ ...outcome, path: relativePath });
  }
  return taken;
}

/** The totals of the pages before, with this page's outcomes added. */
function totalsWith(before: RunTotals | undefined, files: readonly FileOutcome[]): RunTotals {
  const totals: RunTotals = { added: 0, duplicate: 0, refused: 0, unconfirmed: 0, noText: 0, ...before };
  for (const file of files) {
    totals[file.outcome] += 1;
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
}

/** The next page's Cursor, or on the last page the totals and unconfirmed files of every page. */
function pageOf({ libraryId, run, listing, files, left, allowDuplicate }: DonePage): FolderPage {
  const totals = totalsWith(run.before?.totals, files);
  const unconfirmed = [
    ...(run.before?.unconfirmed ?? []),
    ...files.flatMap((file) => (file.outcome === "unconfirmed" ? [file.path] : [])),
  ];
  const last = files.at(-1);
  if (left === 0 || !last) return { totals, unconfirmed };
  const position = { libraryId, folder: listing.realPath, after: last.path, totals, unconfirmed, allowDuplicate };
  return { nextCursor: encodeAddCursor(position) };
}

/** The report of one page of a folder: its files, the folder's summary and where the run stands. */
export function folderReport(done: DonePage): AddBooksReport {
  const { libraryId, run, listing, files } = done;
  const { noText } = totalsWith(undefined, files);
  const folder = { path: run.folder, files: listing.files.length, skipped: listing.skipped, noText };
  // a folder with nothing to add and no pages before has nothing to total
  if (!run.before && listing.files.length === 0) return { libraryId, files, folder };
  return { libraryId, files, folder, page: pageOf(done) };
}

/** The lines that close the text of a folder page. */
export function pageLines(page: FolderPage): string[] {
  if ("nextCursor" in page) {
    return [
      `Not the last page: files of the folder are left. To add them, call calibre_add_books again with cursor: ${page.nextCursor}`,
    ];
  }
  const { added, duplicate, refused, unconfirmed, noText } = page.totals;
  const lines = [
    `Last page: the folder is done. All its pages: ${added} added, ${duplicate} duplicate, ${refused} refused, ` +
      `${unconfirmed} unconfirmed, ${noText} no_text.`,
  ];
  if (page.unconfirmed.length === 0) return lines;
  return [
    ...lines,
    "Unconfirmed, not failed: each may or may not be in the Library. Look for it with calibre_find_books before adding it again:",
    ...page.unconfirmed.map((path) => `- ${path}`),
  ];
}
