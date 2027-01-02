// What a Book text is made from (GLOSSARY: Format stamp): the one rule for "this Book's text did not change", which
// needs the Book's record only, no download. The Book text cache is keyed by it, and the Index compares it (ADR-0071).
import type { BookSummaryRecord } from "../book/book.js";
import { chooseExtractFormat } from "./extract-format.js";

/** The size and `mtime` of one Format file, as Calibre reports them. */
export interface FormatStamp {
  size: number;
  /** Calibre's own string, compared as it is and never parsed. */
  mtime: string;
}

/** What a Book text is made from: its Format's stamp, or the Book's `last_modified` for a Format without one. */
export type MadeFrom =
  | ({ kind: "format_stamp" } & FormatStamp)
  | {
      kind: "last_modified";
      lastModified: string;
    };

/** The Format a Book's text is read from, and what that text is made from. */
export interface ChosenFormat {
  /** Lower case. */
  format: string;
  madeFrom: MadeFrom;
}

/** What the rule reads of a Book: the record of one Book has it, and so has a Book in a list of many. */
export type FormatRecord = Pick<BookSummaryRecord, "formats" | "formatSizes" | "lastModified">;

/**
 * The Format to read a Book's text from, `preference` when the Book has it, and what that text is made from;
 * undefined when the Book has no Format with a text.
 */
export function chooseFormat(book: FormatRecord, preference?: string): ChosenFormat | undefined {
  const format = chooseExtractFormat(book.formats ?? [], preference);
  if (format === undefined) return undefined;
  const file = book.formatSizes?.find((f) => f.format.toLowerCase() === format);
  return {
    format,
    madeFrom:
      file?.mtime === undefined
        ? { kind: "last_modified", lastModified: book.lastModified }
        : { kind: "format_stamp", size: file.size, mtime: file.mtime },
  };
}

/** The value as one string for a cache key: two are equal only for the same kind with the same parts. */
export function madeFromKey(madeFrom: MadeFrom): string {
  return JSON.stringify(
    madeFrom.kind === "format_stamp"
      ? [madeFrom.kind, madeFrom.size, madeFrom.mtime]
      : [madeFrom.kind, madeFrom.lastModified],
  );
}
