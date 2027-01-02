// Ports of the converter adapters (src/adapters/converters/): the local programs that turn a Format
// file into raw text and read its Outline sources (ADR-0004).
import type { ConverterLabel } from "../../domain/book-text/converter-label.js";
import type { PageBound } from "../../domain/book-text/page-bound.js";
import type { ConversionAborted, ConversionTimeout, ExtractionError } from "../../domain/book-text/extraction-error.js";
import type { ConverterStatus } from "../../domain/diagnosis/converters.js";
import type { EmbeddedMetadata } from "../../domain/book/file-probe.js";
import type { BboxPage } from "../../domain/figures/band.js";
import type { FigureSources } from "../../domain/figures/book-figures.js";
import type { ImageConversionUnavailable, WireImage } from "../../domain/figures/figure-image.js";
import type { FigureView } from "../../domain/figures/figure-view.js";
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
  /**
   * The binary's own version; undefined when it gave none or did not answer while the call waited,
   * when no binary ran and for a page-bounded extraction.
   */
  converterVersion?: string | undefined;
}

/**
 * How much of a Format file one extraction reads, and how long it may take: the add path's ISBN scan
 * needs only the front and back matter, never the whole file (#233), and a batch read of a Book text
 * gives the whole file its own length (ADR-0063).
 */
export interface ExtractBound {
  /**
   * Pages from the start and from the end of a PDF converted by pdftotext; other Formats are whole.
   * Omitted = the whole file.
   */
  pages?: PageBound | undefined;
  /** The whole extraction's time budget, in place of the adapter's limit per conversion. */
  timeoutMs: number;
}

/** Turns a Format file into raw text with a local converter (ADR-0004); failures are values. */
export interface TextExtractor {
  /**
   * `signal` is the call's own: when it aborts (the client cancelled, #151), the run stops.
   * Without `bound.pages` the whole file is converted, as the Book text cache needs it.
   */
  extract(file: FormatFile, signal?: AbortSignal, bound?: ExtractBound): Promise<Result<RawText, ExtractionError>>;
}

/** DI token for {@link TextExtractor}. */
export const TEXT_EXTRACTOR = Symbol("TextExtractor");

/**
 * What stops an Outline read before its own limit: the call's signal (when it aborts, the client cancelled and
 * the run stops), and for one Book of a page, how long is left of it.
 */
export type OutlineStop = AbortSignal | { signal?: AbortSignal | undefined; pageLeftMs: number };

/**
 * Reads the Outline sources inside a Format file (ADR-0004, ADR-0023): a PDF's outline (bookmarks)
 * or an EPUB's table of contents anchored in its normalised Book text. Best effort: a Format
 * without one, or one that cannot be read in its own time, gives `{}` and the chapter detector takes over.
 * It fails only for a run stopped by a signal (#151) or by the end of a page (ADR-0063): `{}` then would
 * be cached as if real.
 */
export interface OutlineSourceReader {
  /** A run that only got what was left of a page, and used it up, fails as `conversion_timeout` (ADR-0063). */
  read(
    file: FormatFile,
    text: string,
    stop?: OutlineStop,
  ): Promise<Result<OutlineSources, ConversionAborted | ConversionTimeout>>;
}

/** DI token for {@link OutlineSourceReader}. */
export const OUTLINE_SOURCE_READER = Symbol("OutlineSourceReader");

/** One read of the Figure sources of a PDF. */
export interface FigureSourceRequest {
  file: FormatFile;
  /** pdftotext's raw text of the file when the caller has it; without it the reader runs pdftotext itself. */
  pageText?: string | undefined;
  /** The call's own signal: when it aborts (the client cancelled), the run stops. */
  signal?: AbortSignal | undefined;
  /** How long the whole read may take; without it only each run of a program has a limit. */
  totalMs?: number | undefined;
}

/**
 * Reads what the Figures of a PDF are made from: its page text, its raster images and the geometry of the pages
 * with a bare Figure label. Nothing of a read is kept when a program fails, geometry apart: without that a Figure
 * only lacks its Caption text. A read that reaches its `totalMs` is out of time, geometry or not.
 */
export interface FigureSourceReader {
  /** What every read answers while a program it needs is not installed; starts no process. */
  missing(): ExtractionError | undefined;
  read(request: FigureSourceRequest): Promise<Result<FigureSources, ExtractionError>>;
}

/** DI token for {@link FigureSourceReader}. */
export const FIGURE_SOURCE_READER = Symbol("FigureSourceReader");

/** A PDF whose pages and images are read one after another; usable only while it is open. */
export interface OpenedPdf {
  /** The words of a page with their boxes; undefined past the last page. */
  words(page: number): Promise<Result<BboxPage | undefined, ExtractionError>>;
  /**
   * `view` as a PNG; undefined past the last page. A page or a part of one is drawn with its longest side near
   * `longestSide` pixels; a raster keeps the size it has in the file.
   */
  draw(view: FigureView, longestSide: number): Promise<Result<Uint8Array | undefined, ExtractionError>>;
}

/** Draws the Figures and the pages of a PDF. It needs no text layer, so it reads a scan too. */
export interface PdfImageReader {
  /** What every read answers while a program it needs is not installed; starts no process. */
  missing(): ExtractionError | undefined;
  /** Opens the file for as long as `read` runs, and gives what `read` gives. */
  open<T>(
    request: { file: FormatFile; signal?: AbortSignal | undefined },
    read: (pdf: OpenedPdf) => Promise<T>,
  ): Promise<Result<T, ExtractionError>>;
}

/** DI token for {@link PdfImageReader}. */
export const PDF_IMAGE_READER = Symbol("PdfImageReader");

/** One image to convert. */
export interface ConvertRequest {
  /** An image file, a PNG for one. */
  bytes: Uint8Array;
  /** The longest side it may have, in pixels; a smaller image keeps its size. */
  maxSide: number;
  /** The call's own signal: when it aborts (the client cancelled), the run stops. */
  signal?: AbortSignal | undefined;
}

/** Makes the image a result carries: within a longest side, as the smaller of PNG and JPEG. macOS only (ADR-0058). */
export interface ImageConverter {
  /** What every conversion answers where no image can be made; starts no process. */
  missing(): ImageConversionUnavailable | undefined;
  convert(request: ConvertRequest): Promise<Result<WireImage, ExtractionError | ImageConversionUnavailable>>;
}

/** DI token for {@link ImageConverter}. */
export const IMAGE_CONVERTER = Symbol("ImageConverter");

/**
 * Where the local converters are (#111): the same lookup the {@link TextExtractor}, the
 * {@link OutlineSourceReader} and the {@link FigureSourceReader} run on, so the status and the extraction never disagree.
 */
export interface ConverterLookup {
  /** One entry per converter, found or missing; starts no process. */
  converters(): ConverterStatus[];
}

/** DI token for {@link ConverterLookup}. */
export const CONVERTER_LOOKUP = Symbol("ConverterLookup");

/**
 * Reads the title and authors a file carries itself (a PDF's document info, an EPUB's OPF), before
 * it is uploaded (#33). Best effort: a file without them, or one that cannot be read, gives `{}`.
 */
export interface MetadataReader {
  /** `signal` is the call's own: when it aborts (the client cancelled, #978), the run stops. */
  read(file: FormatFile, signal?: AbortSignal): Promise<EmbeddedMetadata>;
}

/** DI token for {@link MetadataReader}. */
export const METADATA_READER = Symbol("MetadataReader");
