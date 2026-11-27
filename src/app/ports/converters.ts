// Ports of the converter adapters (src/adapters/converters/): the local programs that turn a Format
// file into raw text and read its Outline sources (ADR-0004).
import type { ExtractionError } from "../../domain/book-text/extraction-error.js";
import type { Result } from "../../domain/kernel/result.js";
import type { DetectOptions } from "../../domain/outline/chapters.js";

/** One downloaded Format file of a Book. */
export interface FormatFile {
  /** Lower case, as `chooseExtractFormat` returns it. */
  format: string;
  bytes: Uint8Array;
}

/** A converter's raw output and which converter made it (the normaliser's rule sets depend on it). */
export interface RawText {
  text: string;
  converter: string;
}

/** Turns a Format file into raw text with a local converter (ADR-0004); failures are values. */
export interface TextExtractor {
  extract(file: FormatFile): Promise<Result<RawText, ExtractionError>>;
}

/** DI token for {@link TextExtractor}. */
export const TEXT_EXTRACTOR = Symbol("TextExtractor");

/**
 * The Outline sources inside a Format file (ADR-0004): a PDF's outline (bookmarks) or an EPUB's
 * table of contents anchored in its Book text. Best effort: a Format without one, or one that
 * cannot be read, gives none, and the chapter detector takes over.
 */
export interface OutlineSources {
  read(file: FormatFile, text: string): Promise<DetectOptions>;
}

/** DI token for {@link OutlineSources}. */
export const OUTLINE_SOURCES = Symbol("OutlineSources");
