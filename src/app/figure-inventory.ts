// Use-case: the Figure inventory of one Format (ADR-0058), shared by every Slice that names Figures. It is cached
// with the Book text; one that is not there, or was made under other Figure rules, is read from the file again
// without converting the Book. It implements the FigureInventorySource port. Domain + ports only.
import { BOOK_TEXT_DOWNLOAD_MS } from "../domain/content-server/download-total.js";
import { bookFigures, carriesFigures, type BookFigures, type FigureSources } from "../domain/figures/book-figures.js";
import type { FormatFile } from "../domain/book/format-range.js";
import { err, ok, type Result } from "../domain/kernel/result.js";
import type { BookText, BookTextError, BookTextSource } from "./ports/book-text.js";
import type { ContentServer } from "./ports/content-server.js";
import type { FigureSourceReader } from "./ports/converters.js";
import type { FigureInventoryRequest, FigureInventorySource, FormatFigures } from "./ports/figure-inventory.js";
import type { Clock } from "./ports/runtime.js";
import type { TextCache, TextCacheKey } from "./ports/storage.js";

/** The ports the Figure inventory use-case composes. */
export interface FigureInventoryPorts {
  texts: BookTextSource;
  server: Pick<ContentServer, "formatFile">;
  figures: FigureSourceReader;
  cache: TextCache;
  /** Sets the end of a download and times it against a caller's limit. */
  clock: Clock;
}

/** A {@link FigureInventorySource} over the given ports. */
export function createFigureInventorySource(ports: FigureInventoryPorts): FigureInventorySource {
  return { figures: (request) => figures(ports, request) };
}

async function figures(
  ports: FigureInventoryPorts,
  request: FigureInventoryRequest,
): Promise<Result<FormatFigures, BookTextError>> {
  // converts the Book when it is not cached yet, and reads its Figures from the same download
  const text = await ports.texts.bookText(request);
  if (!text.ok) return text;
  const { format, textFingerprint } = text.value;
  if (!carriesFigures(format)) return ok({ format, textFingerprint, inventory: undefined });
  const inventory = await inventoryOf(ports, request, text.value);
  return inventory.ok ? ok({ format, textFingerprint, inventory: inventory.value }) : inventory;
}

/** The cached inventory of this Book text, or a new one, cached beside it. */
async function inventoryOf(
  ports: FigureInventoryPorts,
  { libraryId, bookId, signal, figuresMs }: FigureInventoryRequest,
  { format, text, converter, madeFrom }: BookText,
): Promise<Result<BookFigures, BookTextError>> {
  const key: TextCacheKey = { libraryId, bookId, format, madeFrom };
  const entry = await ports.cache.get(key);
  if (entry?.figures) return ok(entry.figures);
  const sources = await readFromFile(ports, { libraryId, bookId, format }, { signal, figuresMs });
  if (!sources.ok) return sources;
  const inventory = bookFigures(text, converter, sources.value);
  if (entry) await ports.cache.put(key, { ...entry, figures: inventory });
  return ok(inventory);
}

/** Reads the Figure sources from a download of the file; a caller's `figuresMs` covers both. */
async function readFromFile(
  ports: FigureInventoryPorts,
  file: FormatFile,
  { signal, figuresMs }: Pick<FigureInventoryRequest, "signal" | "figuresMs">,
): Promise<Result<FigureSources, BookTextError>> {
  const missing = ports.figures.missing();
  // no download for a read that cannot be made
  if (missing) return err(missing);
  const started = ports.clock.now();
  const downloadMs = Math.min(BOOK_TEXT_DOWNLOAD_MS, figuresMs ?? BOOK_TEXT_DOWNLOAD_MS);
  const bytes = await ports.server.formatFile(file, { endsAt: started + downloadMs, signal });
  if (!bytes.ok) return bytes;
  const source = { format: file.format, bytes: bytes.value };
  if (figuresMs === undefined) return ports.figures.read({ file: source, signal });
  const totalMs = figuresMs - (ports.clock.now() - started);
  // the download used the time up: no program is started for a read that has none
  if (totalMs <= 0) {
    return err({ code: "conversion_timeout", retryable: true, format: file.format, seconds: figuresMs / 1000 });
  }
  return ports.figures.read({ file: source, signal, totalMs });
}
