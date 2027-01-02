// Use-case: the Book text of one Format (ADR-0004). Picks the Format, serves the cache when the
// Book is unchanged, else downloads the file over the Content Server, converts it locally,
// normalises it and reads its Outline sources from the same bytes (ADR-0023). A cancelled call stops
// its own conversion and caches nothing (#151). It implements the BookTextSource port, which read,
// outline and search inside a Book depend on (ADR-0019). Domain + ports only.
import type { BookNotFound } from "../domain/book/book-details.js";
import { recordedConverterVersion } from "../domain/book-text/converter-label.js";
import type { ConversionAborted } from "../domain/book-text/extraction-error.js";
import { chooseExtractFormat, noTextReason } from "../domain/book-text/extract-format.js";
import { normaliseText, ruleSetsFor } from "../domain/book-text/normalise.js";
import { TEXT_RULES_VERSION, textFingerprint } from "../domain/book-text/text-identity.js";
import { hasTextLayer } from "../domain/book-text/text-layer.js";
import { err, ok, type Result } from "../domain/kernel/result.js";
import { carriesOutlineSources, type OutlineSources } from "../domain/outline/outline-sources.js";
import type { BookText, BookTextError, BookTextRequest, BookTextSource } from "./ports/book-text.js";
import type { ContentServer } from "./ports/content-server.js";
import type { FormatFile, OutlineSourceReader, TextExtractor } from "./ports/converters.js";
import type { CachedText, TextCache } from "./ports/storage.js";

type BookTextServer = Pick<ContentServer, "book" | "formatFile">;

/** The ports the Book text use-case composes (ADR-0019): no other use-case. */
export interface BookTextPorts {
  server: BookTextServer;
  extractor: TextExtractor;
  reader: OutlineSourceReader;
  cache: TextCache;
}

/** A {@link BookTextSource} over the given ports. */
export function createBookTextSource(ports: BookTextPorts): BookTextSource {
  return { bookText: (request) => bookText(ports, request) };
}

/** What a use-case sees of a cache entry: the Offset map stays in the cache. */
function bookTextOf(entry: CachedText, lastModified: string): BookText {
  const { format, text, outlineSources, converter, converterVersion } = entry;
  const made = { textFingerprint: entry.textFingerprint, textRulesVersion: entry.textRulesVersion, lastModified };
  return { format, text, outlineSources, converter, converterVersion, ...made };
}

async function bookText(ports: BookTextPorts, request: BookTextRequest): Promise<Result<BookText, BookTextError>> {
  const { libraryId, bookId } = request;
  const book = await ports.server.book(libraryId, bookId);
  if (!book.ok) return book;
  if (!book.value) return err<BookNotFound>({ code: "book_not_found", id: String(bookId), libraryId });
  const { formats, lastModified } = book.value;
  const format = chooseExtractFormat(formats, request.format);
  // nothing to download: spreadsheets, archives and images have no text to convert
  if (format === undefined) return err({ code: "no_extractable_format", retryable: false, formats });
  const key = { libraryId, bookId, format, lastModified };
  const hit = await ports.cache.get(key);
  if (hit) return ok(bookTextOf(hit, lastModified));
  const converted = await convert(ports, request, format);
  if (!converted.ok) return converted;
  await ports.cache.put(key, converted.value);
  return ok(bookTextOf(converted.value, lastModified));
}

/** Download, convert and normalise one Format, then read its Outline sources from the same bytes. */
async function convert(
  ports: BookTextPorts,
  { libraryId, bookId, signal }: BookTextRequest,
  format: string,
): Promise<Result<CachedText, BookTextError>> {
  const file = await ports.server.formatFile(libraryId, bookId, format);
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
  const outlineSources = await readOutlineSources(ports.reader, { file: formatFile, text, signal });
  // an aborted read is not "no outline": caching the text with `{}` would never read it again
  if (!outlineSources.ok) return outlineSources;
  return ok({
    format,
    text,
    offsetMap: map,
    converter,
    converterVersion: recordedConverterVersion(converter, converterVersion),
    outlineSources: outlineSources.value,
    // computed here only: a cache hit gives back the stored one
    textFingerprint: await textFingerprint(text),
    textRulesVersion: TEXT_RULES_VERSION,
  });
}

/** What the Outline source reader reads: the downloaded file, its normalised text, the call's signal. */
interface OutlineRead {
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
  { file, text, signal }: OutlineRead,
): Promise<Result<OutlineSources, ConversionAborted>> {
  return carriesOutlineSources(file.format) ? reader.read(file, text, signal) : Promise.resolve(ok({}));
}
