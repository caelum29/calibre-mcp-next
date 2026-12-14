// The Preview of a Folder import (ADR-0047, #574): a folder of more than 20 ebook files first shows the
// human what it holds (counts and size per format, sub-folders, the first ten paths) and uploads
// nothing; one Confirmation, bound to its file count and size, starts the run. It never says how many
// files the Library holds already: finding out reads every file. Builds its text and its question. Pure.
import { byCodeUnits, skippedText, type FolderListing, type FolderSummary } from "./add-folder.js";
import type { ConfirmationRefused, FolderSize, IssuedConfirmation } from "./confirmation.js";
import { describeConfirmationRefused, type RefusedCall } from "./confirmation-text.js";

/** A folder of more ebook files than this asks the human first; a smaller one, and `paths`, ask nothing. */
export const ASK_ABOVE_FILES = 20;

/** Paths a Preview shows, the first in path order: enough to recognize the folder. */
export const FIRST_PATHS = 10;

/** One Format's share of a folder: its files and their total size in bytes. */
export interface FormatShare {
  /** The extension, lower case. */
  format: string;
  files: number;
  bytes: number;
}

/** A sub-folder directly inside the folder, with the ebook files under it at any depth. */
export interface SubFolder {
  /** Relative to the folder. */
  path: string;
  files: number;
}

/** What a folder over the limit holds, shown before anything is uploaded, with the Confirmation that starts the run. */
export interface FolderPreview {
  /** Every ebook file's size, summed. */
  bytes: number;
  formats: FormatShare[];
  subFolders: SubFolder[];
  /** The first relative paths in path order. */
  firstPaths: string[];
  confirmation: string;
  expiresAt: string;
  /** The run makes tags of the folders (#576): the Preview says so, and the confirming call repeats it. */
  tagsFromFolders?: true;
}

/** Whether a folder asks the human before its first upload. */
export const asksFirst = (listing: Pick<FolderListing, "files">): boolean => listing.files.length > ASK_ABOVE_FILES;

/** How many ebook files a folder holds and their total size: what its Confirmation binds. */
export function folderSize(listing: Pick<FolderListing, "files">): FolderSize {
  return { files: listing.files.length, bytes: listing.files.reduce((sum, file) => sum + file.size, 0) };
}

const formatOf = (path: string): string => path.slice(path.lastIndexOf(".") + 1).toLowerCase();

/** Each Format's files and size, the largest count first. */
function formatShares(listing: Pick<FolderListing, "files">): FormatShare[] {
  const shares = new Map<string, FormatShare>();
  for (const file of listing.files) {
    const format = formatOf(file.relativePath);
    const share = shares.get(format) ?? { format, files: 0, bytes: 0 };
    shares.set(format, { format, files: share.files + 1, bytes: share.bytes + file.size });
  }
  return [...shares.values()].toSorted((a, b) => b.files - a.files || byCodeUnits(a.format, b.format));
}

/** The sub-folders directly inside the folder that hold ebook files, in path order. */
function subFolders(listing: Pick<FolderListing, "files">): SubFolder[] {
  const counts = new Map<string, number>();
  for (const { relativePath } of listing.files) {
    const slash = relativePath.indexOf("/");
    // a file directly in the folder is in no sub-folder
    if (slash > 0) counts.set(relativePath.slice(0, slash), (counts.get(relativePath.slice(0, slash)) ?? 0) + 1);
  }
  return [...counts].map(([path, files]) => ({ path, files })).toSorted((a, b) => byCodeUnits(a.path, b.path));
}

/** The Preview of a folder, with its signed Confirmation. */
export function folderPreview(
  listing: Pick<FolderListing, "files">,
  issued: IssuedConfirmation,
  tagsFromFolders?: boolean,
): FolderPreview {
  return {
    ...(tagsFromFolders && { tagsFromFolders }),
    bytes: folderSize(listing).bytes,
    formats: formatShares(listing),
    subFolders: subFolders(listing),
    firstPaths: listing.files.slice(0, FIRST_PATHS).map((file) => file.relativePath),
    confirmation: issued.token,
    expiresAt: new Date(issued.expiresAt).toISOString(),
  };
}

const UNITS = ["KB", "MB", "GB", "TB"] as const;

/** A size as a person reads it, with the exact bytes: "3.1 GB (3312345678 bytes)", or "160 bytes". */
export function sizeText(bytes: number): string {
  let value = bytes;
  let unit = "";
  for (const next of UNITS) {
    if (value < 1024) break;
    value /= 1024;
    unit = next;
  }
  return unit === "" ? `${bytes} bytes` : `${value.toFixed(1)} ${unit} (${bytes} bytes)`;
}

const plural = (count: number, noun: string): string => `${count} ${noun}${count === 1 ? "" : "s"}`;

/** The lines both the Preview and the question show: formats, sub-folders, the first paths. */
function contentLines(summary: FolderSummary, preview: FolderPreview): string[] {
  const lines = preview.formats.map(
    ({ format, files, bytes }) => `- ${format}: ${plural(files, "file")}, ${sizeText(bytes)}`,
  );
  if (preview.subFolders.length > 0) {
    lines.push(`Sub-folders: ${preview.subFolders.map((sub) => `${sub.path} (${sub.files})`).join(", ")}.`);
  }
  if (preview.tagsFromFolders) lines.push("Each added Book gets its folders inside this folder as tags.");
  lines.push(
    `First ${preview.firstPaths.length} of ${summary.files} paths:`,
    ...preview.firstPaths.map((path) => `- ${path}`),
  );
  return lines;
}

const ONCE_PER_FILE =
  "Each file is checked before its upload: a Book the Library already holds is not uploaded again (duplicate); " +
  "how many that is shows only as the files are read.";

/** The in-band Preview: what the folder holds, nothing uploaded, and how to start the run once the user says yes. */
export function previewLines(
  libraryId: string,
  { summary, preview }: { summary: FolderSummary; preview: FolderPreview },
): string[] {
  return [
    `This is a preview, nothing uploaded yet: the ${summary.files} ebook files, ${sizeText(preview.bytes)} in all, would be added to Library ${libraryId}.`,
    ...contentLines(summary, preview),
    ONCE_PER_FILE,
    `Show this to the user. Only after the user says yes, call calibre_add_books again with the same folder${preview.tagsFromFolders ? ", tags_from_folders: true" : ""} and confirmation "${preview.confirmation}". ` +
      `It expires at ${preview.expiresAt} and is refused if the folder's files change first; every next_cursor after it carries it, so the user is asked once.`,
  ];
}

/** The form message the human answers: the folder, its size, and what it holds. */
export function folderQuestion(
  libraryId: string,
  { summary, preview }: { summary: FolderSummary; preview: FolderPreview },
): string {
  return [
    `Add the ${summary.files} ebook files of folder ${summary.path} (${sizeText(preview.bytes)}) to Library ${libraryId}?`,
    ...contentLines(summary, preview),
    `Skipped, not read: ${skippedText(summary.skipped)}.`,
    ONCE_PER_FILE,
  ].join("\n");
}

/** The human said no: nothing was uploaded, and the model should not ask again unprompted. */
export function declinedLine(summary: FolderSummary): string {
  return `The user declined: nothing was uploaded from folder ${summary.path}. Do not call again unless the user asks.`;
}

/** How a refused Confirmation names calibre_add_books. */
const ADD_FOLDER_CALL: RefusedCall = {
  tool: "calibre_add_books",
  undone: "uploaded",
  callParams: "another folder, Library or allow_duplicate",
};

/** Why a folder's Confirmation did not apply, and the next step: a new Preview of the folder. */
export function describeFolderConfirmationRefused(error: ConfirmationRefused): string {
  // the call's digest binds tags_from_folders too, which the shared wording does not name (#576)
  const tags = error.reason === "other_call" ? " Give tags_from_folders as the Preview call did." : "";
  // a cursor carries the Confirmation, so passing the cursor again would be refused again
  return `${describeConfirmationRefused(error, ADD_FOLDER_CALL)}${tags} Pass the folder, not the cursor: a cursor carries the old confirmation.`;
}
