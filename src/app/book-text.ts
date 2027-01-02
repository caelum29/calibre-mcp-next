// Use-case: the Book text of one Format (ADR-0004). Picks the Format, serves the cache when the
// Format file is unchanged (ADR-0071), else downloads the file over the Content Server, converts it locally,
// normalises it and reads its Outline sources and Figures from the same bytes (ADR-0023, ADR-0058). A cancelled call
// stops its own download or conversion and caches nothing (#151). It implements the BookTextSource port, which read,
// outline and search inside a Book depend on (ADR-0019). Domain + ports only.
import type { BookNotFound } from "../domain/book/book-details.js";
import { keepsPageBreaks, recordedConverterVersion } from "../domain/book-text/converter-label.js";
import {
  conversionAborted,
  conversionTimeout,
  type ConversionAborted,
  type ConversionTimeout,
} from "../domain/book-text/extraction-error.js";
import { whyNoFormat } from "../domain/book-text/extract-format.js";
import { chooseFormat, type MadeFrom } from "../domain/book-text/format-stamp.js";
import { readFormatText } from "../domain/book-text/format-text.js";
import { normaliseText, ruleSetsFor } from "../domain/book-text/normalise.js";
import {
  conversionLimitMs,
  downloadEndsAt,
  isBatchRead,
  pageLeftMs,
  type BookTextRead,
} from "../domain/book-text/read-limits.js";
import { TEXT_RULES_VERSION, textFingerprint } from "../domain/book-text/text-identity.js";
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
  /** Measures what is left of a read's time limit. */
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
  const use = { cold: isBatchRead(request.read) };
  const hit = await ports.cache.get(key, use);
  if (hit) return ok(bookTextOf(hit, madeFrom));
  const converted = await convert(ports, request, format);
  if (!converted.ok) return converted;
  await ports.cache.put(key, converted.value, use);
  return ok(bookTextOf(converted.value, madeFrom));
}

/** Download, convert and normalise one Format, then read its Outline sources and Figures from the same bytes. */
async function convert(
  ports: BookTextPorts,
  { libraryId, bookId, signal, read = { kind: "call" } }: BookTextRequest,
  format: string,
): Promise<Result<CachedText, BookTextError>> {
  const { clock } = ports;
  const outOfTime = (ms: number) => err(noTimeLeft(format, ms / 1000, signal));
  const pageEnded = () => pageLeftMs(read, clock.now()) === 0;
  // a page that already ended starts nothing
  if (pageEnded()) return outOfTime(0);
  const extracted = await readFormatText(format, {
    download: () =>
      ports.server.formatFile({ libraryId, bookId, format }, { endsAt: downloadEndsAt(read, clock.now()), signal }),
    extract: async (file) => {
      // measured after the download: a page has only what that left of it
      const limitMs = conversionLimitMs(read, clock.now());
      if (limitMs === 0) return outOfTime(0);
      // a tool call's limit is the converter's own
      const limit = read.kind === "call" ? undefined : { timeoutMs: limitMs };
      const raw = await ports.extractor.extract(file, signal, limit);
      return raw.ok ? ok({ ...raw.value, limitMs }) : raw;
    },
  });
  // No failure is cached, no text layer among them: a converter installed later, or a file the user ran OCR on,
  // should get another go.
  if (!extracted.ok) return extracted;
  const { file, raw } = extracted.value;
  const { converter, converterVersion, limitMs } = raw;
  const { text, map } = normaliseText(raw.text, ruleSetsFor(converter));
  // asked after normalising, which takes a while on a long Book: an ended page starts no reader
  if (pageEnded()) return outOfTime(limitMs);
  const [outlineSources, figures] = await Promise.all([
    readOutlineSources(ports, { file, text, signal, read, conversionSeconds: limitMs / 1000 }),
    readFigures(ports, { file, text, signal, read, raw }),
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

/** Why an ended page fails: a call that was cancelled too was not out of time, and a batch run records nothing for it. */
function noTimeLeft(format: string, seconds: number, signal: AbortSignal | undefined) {
  return signal?.aborted ? conversionAborted(format) : conversionTimeout(format, seconds);
}

/** What the source readers read: the downloaded file, its normalised text, the call's signal, the kind of read. */
interface SourceRead {
  file: FormatFile;
  text: string;
  signal: AbortSignal | undefined;
  read: BookTextRead;
}

/**
 * The Outline sources of a PDF or EPUB, read after normalisation: EPUB anchors are offsets into
 * the normalised Book text. Read once: `{}` is cached too, so a failed read is not retried. Only an
 * aborted one fails the call. A page that ended by the time the read is over fails the Book, naming
 * the seconds its conversion was given.
 */
async function readOutlineSources(
  { reader, clock }: BookTextPorts,
  { file, text, signal, read, conversionSeconds }: SourceRead & { conversionSeconds: number },
): Promise<Result<OutlineSources, ConversionAborted | ConversionTimeout>> {
  if (!carriesOutlineSources(file.format)) return ok({});
  const left = pageLeftMs(read, clock.now());
  const sources = await reader.read(file, text, left === undefined ? signal : { signal, pageLeftMs: left });
  if (!sources.ok && sources.error.code === "conversion_aborted") return sources;
  // the reader's own timer may fire just before the clock reaches the page's end, so both are asked
  if (!sources.ok || pageLeftMs(read, clock.now()) === 0) {
    return err(noTimeLeft(file.format, conversionSeconds, signal));
  }
  return sources;
}

// A first read of a Book waits for its Figures too, and a client that gave up by then caches nothing, so each retry
// would end the same way. The PDF outline has the same limit.
const FIGURES_MS = 20_000;

/**
 * The Figures of a PDF, placed in its Book text. Undefined when they could not be read: the Book text is cached
 * without them, and the FigureInventorySource reads them again. Only an aborted read fails the call, as above.
 */
async function readFigures(
  { figures: reader, clock }: BookTextPorts,
  { file, text, signal, read, raw }: SourceRead & { raw: RawText },
): Promise<Result<BookFigures | undefined, ConversionAborted>> {
  if (!carriesFigures(file.format)) return ok(undefined);
  // the Caption scan reads page by page, so a text without page breaks is no use to it
  const pageText = keepsPageBreaks(raw.converter) ? raw.text : undefined;
  // in a page no longer than what is left of it: Figures not read are read again later
  const totalMs = Math.min(FIGURES_MS, pageLeftMs(read, clock.now()) ?? FIGURES_MS);
  const sources = await reader.read({ file, pageText, signal, totalMs });
  if (sources.ok) return ok(bookFigures(text, raw.converter, sources.value));
  return sources.error.code === "conversion_aborted" ? err(sources.error) : ok(undefined);
}
