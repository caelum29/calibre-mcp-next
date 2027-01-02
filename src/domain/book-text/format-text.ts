// The steps every read of a Book's text shares (ADR-0063): download one Format, extract its raw text, check that it
// has a text layer. Pure: the caller hands in the reads, with its own limits, page bound and signal in them.
import type { ContentServerError } from "../content-server/content-server-error.js";
import { err, ok, type Result } from "../kernel/result.js";
import { noTextReason } from "./extract-format.js";
import type { ConversionAborted, ExtractionError } from "./extraction-error.js";
import { hasTextLayer } from "./text-layer.js";

/** One downloaded Format file, its Format lower case. */
interface DownloadedFormat {
  format: string;
  bytes: Uint8Array;
}

/** How a caller reads the Format: its file, then the raw text of that file. */
export interface FormatTextReads<Raw extends { text: string }> {
  download: (format: string) => Promise<Result<Uint8Array, ContentServerError | ConversionAborted>>;
  extract: (file: DownloadedFormat) => Promise<Result<Raw, ExtractionError>>;
}

/** Why a Format gave no raw text: its download, its extraction, or no text layer in it. */
export type FormatTextError = ContentServerError | ExtractionError;

/** The raw text of `format` and the file it came from; a text that is no text layer is `no_text_layer`. */
export async function readFormatText<Raw extends { text: string }>(
  format: string,
  reads: FormatTextReads<Raw>,
): Promise<Result<{ file: DownloadedFormat; raw: Raw }, FormatTextError>> {
  const bytes = await reads.download(format);
  if (!bytes.ok) return bytes;
  const file = { format, bytes: bytes.value };
  const raw = await reads.extract(file);
  if (!raw.ok) return raw;
  if (!hasTextLayer(format, raw.value.text)) {
    return err({ code: "no_text_layer", retryable: false, format, reason: noTextReason(format) });
  }
  return ok({ file, raw: raw.value });
}
