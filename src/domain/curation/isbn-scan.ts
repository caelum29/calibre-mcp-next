// The ISBN scan of a Book already in the Library (#460, #461): the Format the text extraction would choose,
// read with the add path's bound, and the ISBN candidates in its text or why there are none.
// calibre_find_isbn and calibre_lookup_metadata share it. Pure: the use-case hands in the reads.
import { isbnCandidatesInText } from "../book/file-probe.js";
import type { IsbnCandidate } from "../book/extract-isbn.js";
import { chooseExtractFormat } from "../book-text/extract-format.js";
import { readFormatText, type FormatTextError, type FormatTextReads } from "../book-text/format-text.js";
import { err, ok, type Result } from "../kernel/result.js";
import type { NoIsbnReason } from "./isbn-finding.js";

/** What the scan found: candidates in rank order, or why there are none. */
export interface IsbnScan {
  /** The Format the text came from, lower case; null when none was read. */
  format: string | null;
  candidates: IsbnCandidate[];
  /** Set only when there are no candidates. */
  none: NoIsbnReason | null;
}

const without = (format: string | null, none: NoIsbnReason): IsbnScan => ({ format, candidates: [], none });

/** The ISBN candidates in the text of a Book with these Formats, which `reads` extracts within ISBN_SCAN_BOUND. */
export async function scanBookForIsbns(
  formats: string[],
  reads: FormatTextReads<{ text: string }>,
): Promise<Result<IsbnScan, FormatTextError>> {
  const format = chooseExtractFormat(formats);
  if (format === undefined) return ok(without(null, "no_readable_format"));
  const extracted = await readFormatText(format, reads);
  if (!extracted.ok) return withoutText(format, extracted.error);
  const candidates = isbnCandidatesInText(extracted.value.raw.text);
  return ok({ format, candidates, none: candidates.length === 0 ? "no_isbn_in_text" : null });
}

/** A read that gave no text: the failures that only mean "no ISBN here" are findings, the rest fail the scan. */
function withoutText(format: string, error: FormatTextError): Result<IsbnScan, FormatTextError> {
  switch (error.code) {
    case "no_text_layer":
      return ok(without(format, "no_text_layer"));
    case "conversion_timeout":
      return ok(without(format, "out_of_time"));
    case "no_extractable_format":
    case "converter_missing":
      return ok(without(null, "no_readable_format"));
    default:
      return err(error);
  }
}
