// Ports of the converter adapters (src/adapters/converters/): the local programs that turn a Format
// file into raw text and read its Outline sources (ADR-0004).
import type { ConverterLabel } from "../../domain/book-text/converter-label.js";
import type { ConversionAborted, ExtractionError } from "../../domain/book-text/extraction-error.js";
import type { Result } from "../../domain/kernel/result.js";
import type { OutlineSources } from "../../domain/outline/outline-sources.js";

/** One downloaded Format file of a Book. */
export interface FormatFile {
  /** Lower case, as `chooseExtractFormat` returns it. */
  format: string;
  bytes: Uint8Array;
}

/** A converter's raw output and which converter made it (the normaliser's rule sets depend on it). */
export interface RawText {
  text: string;
  converter: ConverterLabel;
}

/** Turns a Format file into raw text with a local converter (ADR-0004); failures are values. */
export interface TextExtractor {
  /** `signal` is the call's own: when it aborts (the client cancelled, #151), the run stops. */
  extract(file: FormatFile, signal?: AbortSignal): Promise<Result<RawText, ExtractionError>>;
}

/** DI token for {@link TextExtractor}. */
export const TEXT_EXTRACTOR = Symbol("TextExtractor");

/**
 * Reads the Outline sources inside a Format file (ADR-0004, ADR-0023): a PDF's outline (bookmarks)
 * or an EPUB's table of contents anchored in its normalised Book text. Best effort: a Format
 * without one, or one that cannot be read in time, gives `{}` and the chapter detector takes over.
 * The one failure is a run stopped by a signal (#151): `{}` then would be cached as if real.
 */
export interface OutlineSourceReader {
  /** `signal` is the call's own: when it aborts (the client cancelled), the run stops. */
  read(file: FormatFile, text: string, signal?: AbortSignal): Promise<Result<OutlineSources, ConversionAborted>>;
}

/** DI token for {@link OutlineSourceReader}. */
export const OUTLINE_SOURCE_READER = Symbol("OutlineSourceReader");
