// What a human or an agent reads when an Index cannot be used: what is wrong, and the one next step (ADR-0067).
import type { IndexError } from "./index-error.js";
import type { WriterClaimState } from "./writer-claim.js";

/** An unusable file is never replaced by this server, since only the user knows whether it is worth keeping. */
const buildAnew = (file: string, build: string): string =>
  `Delete it, with ${file}-wal and ${file}-shm if they are there, then run in a terminal:\n  ${build}`;

function describeBusy(file: string, writer: WriterClaimState | undefined): string {
  if (!writer) return `Another process has the Index ${file} locked.\nTry again in a few seconds.`;
  const since = new Date(writer.since).toISOString().replace(/\.\d+Z$/, "Z");
  const progress = `${writer.booksDone} of ${writer.booksTotal} Books done`;
  return (
    `Another run writes into the Index ${file}: ${writer.holder}, since ${since}, ${progress}.\n` +
    "Searches work meanwhile. Try again when it is done."
  );
}

/** The text of `error`; `build` is the whole command of `index build`. */
export function describeIndexError(error: IndexError, build: string): string {
  switch (error.code) {
    case "index_missing":
      return (
        `No Index is built for the Library "${error.libraryId}".\n` +
        `For a few Books call calibre_refresh_index; for a whole Library run in a terminal:\n  ${build}`
      );
    case "index_incompatible":
      return (
        `The Index ${error.file} is of another ${error.what}: ${error.found}, not ${error.expected}.\n` +
        buildAnew(error.file, build)
      );
    case "index_damaged":
      return `${error.file} is not a readable Index: ${error.reason}.\n${buildAnew(error.file, build)}`;
    case "index_busy":
      return describeBusy(error.file, error.writer);
    case "disk_full":
      return (
        `The disk is full: ${error.folder} takes no more. The Index is whole and keeps every finished Book.\n` +
        "Free some space there, then run it again."
      );
  }
}
