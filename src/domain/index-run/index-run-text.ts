// The texts of `index build`: what a human reads in the terminal (ADR-0067). A Book is named by its id, as in the Server log.
import { describeContentServerError } from "../content-server/content-server-error.js";
import { isExtractionError, type ExtractionError } from "../book-text/extraction-error.js";
import { describeIndexError } from "../index-file/index-error-text.js";
import { listedIds, type LibraryNotFound } from "../library/library-choice.js";
import type { ModelError } from "../models/model-error.js";
import type { RefusedFlag } from "./build-args.js";
import type { BookFailure, IndexRun, IndexRunEvent, IndexRunRefusal, IndexRunStop } from "./index-run.js";

/** The whole commands a text of the build asks the user to run. */
export interface BuildCommands {
  download: string;
  build: string;
}

const books = (count: number): string => (count === 1 ? "1 Book" : `${count} Books`);

const GIB = 1024 ** 3;
const gib = (bytes: number): string => `${(bytes / GIB).toFixed(1)} GiB`;

/** What a build asks for before it starts: about what the Index of 490,000 Chunks takes, and some room beside it. */
export const BUILD_FREE_BYTES = 5 * GIB;

export const describeLackOfRoom = (folder: string, free: number): string =>
  `Not enough room in ${folder}: index build asks for ${gib(BUILD_FREE_BYTES)} of free space and ${gib(free)} are free.`;

/** What the flags of the command are, for the usage of the command line too. */
export const BUILD_FLAGS = [
  "--library <id>           the Library, when the Content Server serves several",
  "--within <expression>    only the Books this Calibre search finds",
  "--again                  with --within: makes those Books again, also the ones the Index holds",
];

/** Where the Index to delete lies: its file, or the folder of all of them when the Library is not known. */
export type IndexPlace = { file: string } | { folder: string };

/** What `--again` alone gets. */
export function describeAgainAlone(place: IndexPlace): string {
  const needs = "--again makes the Books of a Selection again, so it needs --within <expression>.";
  const besides = "Delete the files of the same name that end in -wal and -shm too, if they are there.";
  if ("file" in place) {
    const how = "To make the whole Library again, delete its Index, then run index build without --again:";
    return [needs, how, `  ${place.file}`, besides].join("\n");
  }
  return [
    needs,
    // the folder alone would read as the thing to delete, with the Indexes of the other Libraries in it
    "To make the whole Library again, delete only the Index of that Library, then run index build without --again.",
    "This folder holds one Index per Library, each named after its Library ID:",
    `  ${place.folder}`,
    besides,
    "With the --library <id> of a served Library, and the Content Server running, this message names the file.",
  ].join("\n");
}

/** Why another argument is refused, and the flags there are. */
export function describeRefusedFlag(refused: RefusedFlag): string {
  const what =
    refused.reason === "unknown" ? `index build takes no ${refused.argument}.` : `${refused.flag} needs a value.`;
  return [`${what} Its flags are:`, ...BUILD_FLAGS.map((flag) => `  ${flag}`)].join("\n");
}

/** The line of one event of the run. */
export function describeRunEvent(event: IndexRunEvent, again: boolean): string {
  if (event.kind === "started") return describeStarted(event, again);
  const place = `${event.number} of ${event.of}: Book ${event.bookId}`;
  if (event.kind === "skipped") return `${place} skipped: ${reasonOf(event.error)}`;
  const indexed = `${place}, ${event.chunks === 1 ? "1 Chunk" : `${event.chunks} Chunks`}`;
  return event.figuresUnread ? `${indexed}, without its Figures: ${reasonOf(event.figuresUnread)}` : indexed;
}

function describeStarted(
  { libraryId, selected, waiting, hints }: Extract<IndexRunEvent, { kind: "started" }>,
  again: boolean,
): string {
  const library = `Library ${libraryId}:`;
  if (selected === 0) return [`${library} no Book is selected.`, ...hints].join("\n");
  if (waiting === 0) return `${library} the Index holds all of the ${books(selected)}, so there is nothing to do.`;
  if (again) return `${library} ${books(waiting)} to make again.`;
  return `${library} ${books(waiting)} to index, ${selected - waiting} already in the Index.`;
}

/** The ids of `failed` by what went wrong, such as `Books 3, 9`. */
function idsByReason(failed: readonly { bookId: number; error: BookFailure }[]): { ids: string; reason: string }[] {
  const byReason = new Map<string, number[]>();
  for (const { bookId, error } of failed) {
    const reason = reasonOf(error);
    byReason.set(reason, [...(byReason.get(reason) ?? []), bookId]);
  }
  return [...byReason].map(([reason, bookIds]) => ({
    ids: `${bookIds.length === 1 ? "Book" : "Books"} ${bookIds.join(", ")}`,
    reason,
  }));
}

/** What the run did: the numbers, the Books that were skipped or lack their Figures by reason, and what ended it early. */
export function describeRun({ added, skipped, withoutFigures, remaining, stopped }: IndexRun, build: string): string {
  return [
    ...(stopped ? [describeStop(stopped, build)] : []),
    `${books(added)} added, ${skipped.length} skipped, ${remaining} remaining.`,
    ...idsByReason(skipped).map(({ ids, reason }) => `  ${ids}: ${reason}`),
    ...idsByReason(withoutFigures ?? []).map(({ ids, reason }) => `  ${ids} added without Figures: ${reason}`),
    ...(stopped
      ? ["Every finished Book is kept. The same command goes on with the rest; with --again it starts over."]
      : []),
  ].join("\n");
}

function describeStop(stopped: IndexRunStop, build: string): string {
  if (stopped.code === "cancelled" || stopped.code === "time_up") return "Stopped.";
  return describeIndexError(stopped, build);
}

/** Why the run did not begin, and the next step. */
export function describeRefusal(error: IndexRunRefusal, commands: BuildCommands): string {
  switch (error.code) {
    case "library_not_found":
      return describeNoLibrary(error);
    case "models_missing":
    case "models_unusable":
      return `${describeModels(error)}\nDownload the search models first:\n  ${commands.download}`;
    case "index_missing":
    case "index_incompatible":
    case "index_damaged":
    case "index_busy":
    case "disk_full":
      return describeIndexError(error, commands.build);
    default:
      return describeContentServerError(error);
  }
}

function describeNoLibrary({ reason, libraryId, known }: LibraryNotFound): string {
  const served = `Library IDs: ${listedIds(known)}`;
  if (libraryId !== null) return `The Content Server serves no Library "${libraryId}". ${served}.`;
  const why = reason === "write_needs_library" ? "serves several Libraries" : "has no default Library";
  return `The Content Server ${why}: name one with --library. ${served}.`;
}

const describeModels = (error: ModelError): string =>
  error.code === "models_missing"
    ? ["These files of the search models are missing:", ...error.paths.map((path) => `  ${path}`)].join("\n")
    : `The search model ${error.path} cannot be used: ${error.reason}.`;

/** Why a Book was skipped, in a few words; equal for Books that share the reason. */
function reasonOf(error: BookFailure): string {
  if (isExtractionError(error)) return unreadReason(error);
  switch (error.code) {
    case "book_not_found":
      return "no longer in the Library";
    case "format_not_found":
      return `no ${error.format.toUpperCase()}`;
    case "format_file_missing":
      return `the file of its ${error.format.toUpperCase()} is gone from the Library`;
    case "models_missing":
    case "models_unusable":
      return describeModels(error);
    default:
      return describeContentServerError(error);
  }
}

function unreadReason(error: ExtractionError): string {
  if (error.code === "no_extractable_format") return "no Format with text";
  const format = error.format.toUpperCase();
  switch (error.code) {
    case "no_text_layer":
      return `its ${format} has no text layer`;
    case "file_encrypted":
      return `its ${format} is encrypted or DRM-locked`;
    case "file_corrupted":
      return `its ${format} looks damaged (${error.detail})`;
    case "extraction_failed":
      return `its ${format} could not be converted (${error.detail})`;
    case "conversion_timeout":
      return `converting its ${format} took longer than ${error.seconds} s`;
    case "conversion_aborted":
      return `converting its ${format} was stopped`;
    case "converter_missing":
      return `reading its ${format} needs ${error.converter}, which is not installed`;
  }
}
