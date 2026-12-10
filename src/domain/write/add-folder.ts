// Folder mode of calibre_add_books (ADR-0047, #571): which files under a folder are added, what is
// skipped and why (counted, never named), the refusals of the folder itself, and the text that sums
// a folder up. Pure: the local-files adapter and its fake both classify entries with these rules.
import type { Result } from "../kernel/result.js";

/** The Formats a folder is searched for, as their extensions name them (lower case). */
export const FOLDER_FORMATS = ["pdf", "epub", "mobi", "azw", "azw3", "fb2", "djvu"] as const;

/** Why an entry under the folder was not taken; the result counts these and never names the entry. */
export type SkipReason = "hidden" | "partial" | "not_ebook" | "empty" | "link_out_of_root" | "unreadable";

/** Skipped entries per reason; a reason nothing was skipped for is absent. */
export type SkipCounts = Partial<Record<SkipReason, number>>;

/** One ebook file the walk found. */
export interface FolderFile {
  /** Absolute, under the folder as given, for LocalFiles.open. */
  path: string;
  /** Relative to the folder, `/`-separated: what the result shows. */
  relativePath: string;
  /** In bytes. */
  size: number;
}

/** What a walk of a folder found: the ebook files in path order, and the counts of what it skipped. */
export interface FolderListing {
  files: FolderFile[];
  skipped: SkipCounts;
}

/** A path outside every Add root, judged by its real location. */
export interface PathNotAllowed {
  code: "path_not_allowed";
  path: string;
  roots: readonly string[];
}

/** A folder inside an Add root that cannot be walked: nothing there, a file, or no permission. */
export interface FolderUnreadable {
  code: "folder_unreadable";
  path: string;
  reason: "missing" | "not_a_folder" | "denied";
}

/** Why a folder is not walked at all. */
export type FolderRefusal = PathNotAllowed | FolderUnreadable;

/** A call that gives neither or both of `folder` and `paths`, or a folder over the limit of this version. */
export type AddBooksInputError =
  | { code: "invalid_input"; reason: "folder_and_paths" | "no_folder_or_paths" }
  | { code: "invalid_input"; reason: "folder_too_large"; files: number; limit: number };

/** Ebook files one folder call adds; a larger folder waits for the Preview (#574). */
export const MAX_FOLDER_FILES = 20;

/** What a folder call reports beside its files. */
export interface FolderSummary {
  /** The folder as the call gave it. */
  path: string;
  /** Ebook files found. */
  files: number;
  skipped: SkipCounts;
  /** Added PDFs whose first pages gave no text. */
  noText: number;
}

/** The two modes of a call: the files it names, or one folder. */
export type AddMode = { kind: "paths"; paths: readonly string[] } | { kind: "folder"; folder: string };

/** Whether an entry name is hidden: a dot file or a dot folder. */
export function isHidden(name: string): boolean {
  throw new Error(`not implemented: isHidden(${name})`);
}

/** Why a regular file named `name` of `size` bytes is skipped, or undefined when it is an ebook to add. */
export function skipReasonOf(name: string, size: number): SkipReason | undefined {
  throw new Error(`not implemented: skipReasonOf(${name}, ${size})`);
}

/** Counts one skipped entry. */
export function countSkip(counts: SkipCounts, reason: SkipReason): void {
  throw new Error(`not implemented: countSkip(${String(counts)}, ${reason})`);
}

/** The files in path order: by their path relative to the folder, code unit by code unit. */
export function inPathOrder(files: readonly FolderFile[]): FolderFile[] {
  throw new Error(`not implemented: inPathOrder(${files.length})`);
}

/** The mode a call asks for: exactly one of `folder` and `paths`. */
export function addModeOf(request: {
  paths?: readonly string[] | undefined;
  folder?: string | undefined;
}): Result<AddMode, AddBooksInputError> {
  throw new Error(`not implemented: addModeOf(${String(request)})`);
}

/** The refusal of a folder with more ebook files than one call adds, or undefined. */
export function folderTooLarge(listing: FolderListing): AddBooksInputError | undefined {
  throw new Error(`not implemented: folderTooLarge(${listing.files.length})`);
}

/** What the model reads for a folder refusal or an input error: the cause and the next step. */
export function describeFolderModeError(error: FolderRefusal | AddBooksInputError): string {
  throw new Error(`not implemented: describeFolderModeError(${error.code})`);
}

/** The lines that open the text of a folder call: what was found, what was skipped, no_text. */
export function folderLines(summary: FolderSummary): string[] {
  throw new Error(`not implemented: folderLines(${summary.path})`);
}
