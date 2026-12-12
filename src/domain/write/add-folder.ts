// The Folder import of calibre_add_books (ADR-0047, #571): which files under a folder are added, what
// is skipped and why (counted, never named), the refusals of the folder itself, and the text that sums
// a folder up. Pure: the local-files adapter and its fake both classify entries with these rules.
import { err, ok, type Result } from "../kernel/result.js";

/** The Formats a folder is searched for, as their extensions name them (lower case). */
export const FOLDER_FORMATS = ["pdf", "epub", "mobi", "azw", "azw3", "fb2", "djvu"] as const;

/** Why an entry under the folder was not taken, in the order the text lists them. */
export const SKIP_REASONS = ["hidden", "partial", "not_ebook", "empty", "link_out_of_root", "unreadable"] as const;

/** Why an entry under the folder was not taken; the result counts these and never names the entry. */
export type SkipReason = (typeof SKIP_REASONS)[number];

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
  /** The folder's real path, links resolved: what a Cursor is bound to. */
  realPath: string;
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
  | { code: "invalid_input"; reason: "folder_and_paths" | "cursor_and_paths" | "no_folder_or_paths" }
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

/** The modes of a call: the files it names, one folder, or the Cursor that continues a folder. */
export type AddMode =
  | { kind: "paths"; paths: readonly string[] }
  | { kind: "folder"; folder: string }
  | { kind: "cursor"; cursor: string; folder: string | undefined };

const PARTIAL = /\.(part|crdownload)$/i;
const FORMATS: ReadonlySet<string> = new Set(FOLDER_FORMATS);

/** Whether an entry name is hidden: a dot file or a dot folder. */
export function isHidden(name: string): boolean {
  return name.startsWith(".");
}

/** Why a regular file named `name` of `size` bytes is skipped, or undefined when it is an ebook to add. */
export function skipReasonOf(name: string, size: number): SkipReason | undefined {
  if (isHidden(name)) return "hidden";
  // a browser's unfinished download: the real file arrives under another name
  if (PARTIAL.test(name)) return "partial";
  const dot = name.lastIndexOf(".");
  if (dot <= 0 || !FORMATS.has(name.slice(dot + 1).toLowerCase())) return "not_ebook";
  return size === 0 ? "empty" : undefined;
}

/** Counts one skipped entry. */
export function countSkip(counts: SkipCounts, reason: SkipReason): void {
  counts[reason] = (counts[reason] ?? 0) + 1;
}

/** The files in path order: by their path relative to the folder, code unit by code unit. */
export function inPathOrder(files: readonly FolderFile[]): FolderFile[] {
  return files.toSorted((a, b) => byCodeUnits(a.relativePath, b.relativePath));
}

/** Compares two names code unit by code unit, not by the locale: the same folder lists the same way on every machine. */
export const byCodeUnits = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** The mode a call asks for: `paths`, or a folder by `folder`, `cursor` or both, never beside `paths`. */
export function addModeOf(request: {
  paths?: readonly string[] | undefined;
  folder?: string | undefined;
  cursor?: string | undefined;
}): Result<AddMode, AddBooksInputError> {
  const { paths, folder, cursor } = request;
  if (cursor !== undefined && paths !== undefined) return err({ code: "invalid_input", reason: "cursor_and_paths" });
  if (folder !== undefined && paths !== undefined) return err({ code: "invalid_input", reason: "folder_and_paths" });
  if (cursor !== undefined) return ok({ kind: "cursor", cursor, folder });
  if (folder !== undefined) return ok({ kind: "folder", folder });
  if (paths !== undefined) return ok({ kind: "paths", paths });
  return err({ code: "invalid_input", reason: "no_folder_or_paths" });
}

/** The refusal of a folder with more ebook files than one call adds, or undefined. */
export function folderTooLarge(listing: Pick<FolderListing, "files">): AddBooksInputError | undefined {
  const files = listing.files.length;
  return files > MAX_FOLDER_FILES
    ? { code: "invalid_input", reason: "folder_too_large", files, limit: MAX_FOLDER_FILES }
    : undefined;
}

function describeFolderRefusal(error: FolderRefusal): string {
  if (error.code === "path_not_allowed") {
    const roots = error.roots.length > 0 ? error.roots.join(", ") : "none are set";
    return (
      `The folder is outside the folders this server may add from: ${roots}. Ask the user for the folder's path as ` +
      "their computer shows it (a path inside a virtual machine or sandbox is not one), or to add it to CALIBRE_MCP_ADD_ROOTS."
    );
  }
  switch (error.reason) {
    case "missing":
      return "No folder is at this path. Check the path with the user, then call again.";
    case "not_a_folder":
      return "This path is a file, not a folder. Pass it in paths instead.";
    case "denied":
      return "This server may not read the folder (no permission). Ask the user to allow it, or to move the files.";
  }
}

/** Whether a call's error is a folder refusal or an input error, which {@link describeFolderModeError} words. */
export function isFolderModeError<E extends { code: string }>(
  error: E | FolderRefusal | AddBooksInputError,
): error is FolderRefusal | AddBooksInputError {
  return error.code === "path_not_allowed" || error.code === "folder_unreadable" || error.code === "invalid_input";
}

/** What the model reads for a folder refusal or an input error: the cause and the next step. */
export function describeFolderModeError(error: FolderRefusal | AddBooksInputError): string {
  if (error.code !== "invalid_input") return describeFolderRefusal(error);
  switch (error.reason) {
    case "folder_and_paths":
      return "Give either folder or paths, not both.";
    case "cursor_and_paths":
      return "A cursor continues a folder: pass it without paths.";
    case "no_folder_or_paths":
      return "Give the files to add: folder (one folder) or paths (a list of files).";
    case "folder_too_large":
      return (
        `The folder holds ${error.files} ebook files, and this server adds a folder of up to ${error.limit} for now: ` +
        "larger folders come with a Preview the user confirms. Pass a smaller sub-folder, or the paths in batches."
      );
  }
}

/** The skip reasons with a count, each with it, in the order of {@link SKIP_REASONS}. */
export function skipCountsInOrder(skipped: SkipCounts): [SkipReason, number][] {
  return SKIP_REASONS.flatMap((reason) => {
    const count = skipped[reason] ?? 0;
    return count > 0 ? [[reason, count]] : [];
  });
}

/** "2 hidden, 1 empty", in a fixed order; "none" when nothing was skipped. */
function skippedText(skipped: SkipCounts): string {
  const parts = skipCountsInOrder(skipped).map(([reason, count]) => `${count} ${reason}`);
  return parts.length > 0 ? parts.join(", ") : "none";
}

/** The lines that open the text of a folder call: what was found, what was skipped, no_text. */
export function folderLines(summary: FolderSummary): string[] {
  const skipped = `Skipped, not read: ${skippedText(summary.skipped)}.`;
  if (summary.files === 0) {
    const none = Object.keys(summary.skipped).length === 0 ? "holds no files" : "holds no ebook files";
    return [`Folder ${summary.path} ${none} (${FOLDER_FORMATS.join(", ")}). ${skipped}`];
  }
  const plural = summary.files === 1 ? "" : "s";
  const lines = [
    `Folder ${summary.path}: ${summary.files} ebook file${plural}; paths below are relative to it. ${skipped}`,
  ];
  if (summary.noText > 0) {
    lines.push(
      `no_text: ${summary.noText} added PDF${summary.noText === 1 ? "" : "s"} gave no text on the first pages ` +
        "(a scan): added as they are, with no tag set. Propose a tag to the user if it helps.",
    );
  }
  return lines;
}
