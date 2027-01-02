// Use-case: the Book text of one Format (ADR-0004). Picks the Format, serves the cache when the
// Format file is unchanged (ADR-0071), else downloads the file over the Content Server, converts it locally,
// normalises it and reads its Outline sources and Figures from the same bytes (ADR-0023, ADR-0058). A cancelled call stops
// its own download or conversion and caches nothing (#151). It implements the BookTextSource port, which read,
// outline and search inside a Book depend on (ADR-0019). Domain + ports only.
import type { BookNotFound } from "../domain/book/book-details.js";
import { keepsPageBreaks, recordedConverterVersion } from "../domain/book-text/converter-label.js";
import type { ConversionAborted, ConversionTimeout } from "../domain/book-text/extraction-error.js";
import { noTextReason, whyNoFormat } from "../domain/book-text/extract-format.js";
import { chooseFormat, type MadeFrom } from "../domain/book-text/format-stamp.js";
import { normaliseText, ruleSetsFor } from "../domain/book-text/normalise.js";
import { TEXT_RULES_VERSION, textFingerprint } from "../domain/book-text/text-identity.js";
import { hasTextLayer } from "../domain/book-text/text-layer.js";
import { BOOK_TEXT_DOWNLOAD_MS } from "../domain/content-server/download-total.js";
import { bookFigures, carriesFigures, type BookFigures } from "../domain/figures/book-figures.js";
import { err, ok, type Result } from "../domain/kernel/result.js";
import { carriesOutlineSources, type OutlineSources } from "../domain/outline/outline-sources.js";
import type { BookText, BookTextError, BookTextRequest, BookTextSource } from "./ports/book-text.js";
import type { ContentServer } from "./ports/content-server.js";
import type {
  FigureSourceReader,
  FormatFile,
  OutlineSourceReader,
  RawText,
  TextExtractor,
} from "./ports/converters.js";
import type { Clock } from "./ports/runtime.js";
import type { CachedText, TextCache } from "./ports/storage.js";

type BookTextServer = Pick<ContentServer, "book" | "formatFile">;

/** The ports the Book text use-case composes (ADR-0019): no other use-case. */
export interface BookTextPorts {
  server: BookTextServer;
  extractor: TextExtractor;
  reader: OutlineSourceReader;
  figures: FigureSourceReader;
  cache: TextCache;
  /** Sets the end of a download. */
  clock: Clock;
}

/** A {@link BookTextSource} over the given ports. */
export function createBookTextSource(ports: BookTextPorts): BookTextSource {
  return { bookText: (request) => bookText(ports, request) };
}

/** What a use-case sees of a cache entry: the Offset map stays in the cache, the Figures have their own port. */
function bookTextOf({ offsetMap: _, figures: __, ...entry }: CachedText, madeFrom: MadeFrom): BookText {
  return { ...entry, madeFrom };
}

async function bookText(ports: BookTextPorts, request: BookTextRequest): Promise<Result<BookText, BookTextError>> {
  const { libraryId, bookId } = request;
  const book = await ports.server.book(libraryId, bookId);
  if (!book.ok) return book;
  if (!book.value) return err<BookNotFound>({ code: "book_not_found", id: String(bookId), libraryId });
  const chosen = chooseFormat(book.value, request.format);
  // nothing to download: the asked Format is not there, or spreadsheets, archives and images have no text
  if (!chosen) return err(whyNoFormat({ bookId, formats: book.value.formats }, request.format));
  const { format, madeFrom } = chosen;
  const key = { libraryId, bookId, format, madeFrom };
  const hit = await ports.cache.get(key);
  if (hit) return ok(bookTextOf(hit, madeFrom));
  const converted = await convert(ports, request, format);
  if (!converted.ok) return converted;
  await ports.cache.put(key, converted.value);
  return ok(bookTextOf(converted.value, madeFrom));
}

/** Download, convert and normalise one Format, then read its Outline sources and Figures from the same bytes. */
async function convert(
  ports: BookTextPorts,
  { libraryId, bookId, signal }: BookTextRequest,
  format: string,
): Promise<Result<CachedText, BookTextError>> {
  const file = await ports.server.formatFile(
    { libraryId, bookId, format },
    { endsAt: ports.clock.now() + BOOK_TEXT_DOWNLOAD_MS, signal },
  );
  if (!file.ok) return file;
  const formatFile = { format, bytes: file.value };
  const raw = await ports.extractor.extract(formatFile, signal);
  if (!raw.ok) return raw;
  // No text layer is not cached: a converter installed later, or OCR'd by the user, should get another go.
  if (!hasTextLayer(format, raw.value.text)) {
    return err({ code: "no_text_layer", retryable: false, format, reason: noTextReason(format) });
  }
  const { converter, converterVersion } = raw.value;
  const { text, map } = normaliseText(raw.value.text, ruleSetsFor(converter));
  const [outlineSources, figures] = await Promise.all([
    readOutlineSources(ports.reader, { file: formatFile, text, signal }),
    readFigures(ports.figures, { file: formatFile, text, signal, raw: raw.value }),
  ]);
  // an aborted read is not "no outline": caching the text with `{}` would never read it again
  if (!outlineSources.ok) return outlineSources;
  if (!figures.ok) return figures;
  return ok({
    format,
    text,
    offsetMap: map,
    converter,
    converterVersion: recordedConverterVersion(converter, converterVersion),
    outlineSources: outlineSources.value,
    figures: figures.value,
    // computed here only: a cache hit gives back the stored one
    textFingerprint: await textFingerprint(text),
    textRulesVersion: TEXT_RULES_VERSION,
  });
}

/** What the source readers read: the downloaded file, its normalised text, the call's signal. */
interface SourceRead {
  file: FormatFile;
  text: string;
  signal: AbortSignal | undefined;
}

/**
 * The Outline sources of a PDF or EPUB, read after normalisation: EPUB anchors are offsets into
 * the normalised Book text. Read once: `{}` is cached too, so a failed read is not retried; only
 * an aborted one fails the call.
 */
function readOutlineSources(
  reader: OutlineSourceReader,
  { file, text, signal }: SourceRead,
): Promise<Result<OutlineSources, ConversionAborted | ConversionTimeout>> {
  return carriesOutlineSources(file.format) ? reader.read(file, text, signal) : Promise.resolve(ok({}));
}

// A first read of a Book waits for its Figures too, and a client that gave up by then caches nothing, so each retry
// would end the same way. The PDF outline has the same limit.
const FIGURES_MS = 20_000;

/**
 * The Figures of a PDF, placed in its Book text. Undefined when they could not be read: the Book text is cached
 * without them, and the FigureInventorySource reads them again. Only an aborted read fails the call, as above.
 */
async function readFigures(
  reader: FigureSourceReader,
  { file, text, signal, raw }: SourceRead & { raw: RawText },
): Promise<Result<BookFigures | undefined, ConversionAborted>> {
  if (!carriesFigures(file.format)) return ok(undefined);
  // the Caption scan reads page by page, so a text without page breaks is no use to it
  const pageText = keepsPageBreaks(raw.converter) ? raw.text : undefined;
  const sources = await reader.read({ file, pageText, signal, totalMs: FIGURES_MS });
  if (sources.ok) return ok(bookFigures(text, raw.converter, sources.value));
  return sources.error.code === "conversion_aborted" ? err(sources.error) : ok(undefined);
}
