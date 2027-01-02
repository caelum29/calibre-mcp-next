// The ISBN scan of a Book already in the Library (#460, #461): the Format the text extraction would choose,
// read with the add path's bound, and the ISBN candidates in its text or why there are none.
// calibre_find_isbn and calibre_lookup_metadata share it. Pure: the use-case hands in the reads.
import type { ContentServerError } from "../content-server/content-server-error.js";
import { isbnCandidatesInText } from "../book/file-probe.js";
import type { IsbnCandidate } from "../book/extract-isbn.js";
import { chooseExtractFormat } from "../book-text/extract-format.js";
import type { ConversionAborted, ExtractionError } from "../book-text/extraction-error.js";
import { hasTextLayer } from "../book-text/text-layer.js";
import { err, ok, type Result } from "../kernel/result.js";
import type { NoIsbnReason } from "./isbn-finding.js";

/** How the scan reads the Book: one Format's file, and its text within ISBN_SCAN_BOUND. */
export interface IsbnScanReads {
  download: (format: string) => Promise<Result<Uint8Array, ContentServerError | ConversionAborted>>;
  extract: (format: string, bytes: Uint8Array) => Promise<Result<{ text: string }, ExtractionError>>;
}

/** What the scan found: candidates in rank order, or why there are none. */
export interface IsbnScan {
  /** The Format the text came from, lower case; null when none was read. */
  format: string | null;
  candidates: IsbnCandidate[];
  /** Set only when there are no candidates. */
  none: NoIsbnReason | null;
}

const without = (format: string | null, none: NoIsbnReason): IsbnScan => ({ format, candidates: [], none });

/** The ISBN candidates in the text of a Book with these Formats. */
export async function scanBookForIsbns(
  formats: string[],
  reads: IsbnScanReads,
): Promise<Result<IsbnScan, ContentServerError | ExtractionError>> {
  const format = chooseExtractFormat(formats);
  if (format === undefined) return ok(without(null, "no_readable_format"));
  const file = await reads.download(format);
  if (!file.ok) return file;
  const raw = await reads.extract(format, file.value);
  if (!raw.ok) return withoutText(format, raw.error);
  // the same rule the Book text use-case applies before it keeps a text
  if (!hasTextLayer(format, raw.value.text)) return ok(without(format, "no_text_layer"));
  const candidates = isbnCandidatesInText(raw.value.text);
  return ok({ format, candidates, none: candidates.length === 0 ? "no_isbn_in_text" : null });
}

/** An extraction that gave no text: the ones that only mean "no ISBN here" are findings, the rest fail the scan. */
function withoutText(format: string, error: ExtractionError): Result<IsbnScan, ExtractionError> {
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
