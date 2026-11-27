// Use-case: the Book text of one Format (ADR-0004). Picks the Format, serves the cache when the
// Book is unchanged, else downloads the file over the Content Server, converts it locally and
// normalises it. It implements the BookTextSource port, which read, outline and search inside a
// Book depend on (ADR-0019). Domain + ports only.
import type { BookNotFound } from "../domain/book/book-details.js";
import { chooseExtractFormat, noTextReason } from "../domain/book-text/extract-format.js";
import { normaliseText, ruleSetsFor } from "../domain/book-text/normalise.js";
import { err, ok, type Result } from "../domain/kernel/result.js";
import type { BookText, BookTextError, BookTextRequest, BookTextSource } from "./ports/book-text.js";
import type { ContentServer } from "./ports/content-server.js";
import type { TextExtractor } from "./ports/converters.js";
import type { CachedText, TextCache } from "./ports/storage.js";

/** The ports the Book text use-case composes (ADR-0019): no other use-case. */
export interface BookTextPorts {
  server: ContentServer;
  extractor: TextExtractor;
  cache: TextCache;
}

/** A {@link BookTextSource} over the given ports. */
export function createBookTextSource(ports: BookTextPorts): BookTextSource {
  return { bookText: (request) => bookText(ports, request) };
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
  if (hit) return ok({ ...hit, cached: true });
  const converted = await convert(ports, request, format);
  if (!converted.ok) return converted;
  await ports.cache.put(key, converted.value);
  return ok({ ...converted.value, cached: false });
}

/** Download, convert and normalise one Format. */
async function convert(
  ports: BookTextPorts,
  { libraryId, bookId }: BookTextRequest,
  format: string,
): Promise<Result<CachedText, BookTextError>> {
  const file = await ports.server.formatFile(libraryId, bookId, format);
  if (!file.ok) return file;
  const raw = await ports.extractor.extract({ format, bytes: file.value });
  if (!raw.ok) return raw;
  // An empty result is not cached: a converter installed later, or OCR'd by the user, should get another go.
  if (raw.value.text.trim() === "") {
    return err({ code: "no_text_layer", retryable: false, format, reason: noTextReason(format) });
  }
  const { text, map } = normaliseText(raw.value.text, ruleSetsFor(raw.value.converter));
  return ok({ format, text, offsetMap: map, converter: raw.value.converter });
}
