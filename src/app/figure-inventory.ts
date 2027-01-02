// Use-case: the Figure inventory of one Format (ADR-0058), shared by every Slice that names Figures. It is cached
// with the Book text; one that is not there, or was made under other Figure rules, is read from the file again
// without converting the Book. It implements the FigureInventorySource port. Domain + ports only.
import { downloadEndsAt, isBatchRead } from "../domain/book-text/read-limits.js";
import { bookFigures, carriesFigures, type BookFigures } from "../domain/figures/book-figures.js";
import { err, ok, type Result } from "../domain/kernel/result.js";
import type { BookText, BookTextError, BookTextRequest, BookTextSource } from "./ports/book-text.js";
import type { ContentServer } from "./ports/content-server.js";
import type { FigureSourceReader } from "./ports/converters.js";
import type { FigureInventorySource, FormatFigures } from "./ports/figure-inventory.js";
import type { Clock } from "./ports/runtime.js";
import type { TextCache, TextCacheKey } from "./ports/storage.js";

/** The ports the Figure inventory use-case composes. */
export interface FigureInventoryPorts {
  texts: BookTextSource;
  server: Pick<ContentServer, "formatFile">;
  figures: FigureSourceReader;
  cache: TextCache;
  /** Sets the end of a download. */
  clock: Clock;
}

/** A {@link FigureInventorySource} over the given ports. */
export function createFigureInventorySource(ports: FigureInventoryPorts): FigureInventorySource {
  return { figures: (request) => figures(ports, request) };
}

async function figures(
  ports: FigureInventoryPorts,
  request: BookTextRequest,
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
  { libraryId, bookId, signal, read = { kind: "call" } }: BookTextRequest,
  { format, text, converter, madeFrom }: BookText,
): Promise<Result<BookFigures, BookTextError>> {
  const key: TextCacheKey = { libraryId, bookId, format, madeFrom };
  const use = { cold: isBatchRead(read) };
  const entry = await ports.cache.get(key, use);
  if (entry?.figures) return ok(entry.figures);
  const missing = ports.figures.missing();
  // no download for a read that cannot be made
  if (missing) return err(missing);
  const file = await ports.server.formatFile(
    { libraryId, bookId, format },
    { endsAt: downloadEndsAt(read, ports.clock.now()), signal },
  );
  if (!file.ok) return file;
  const sources = await ports.figures.read({ file: { format, bytes: file.value }, signal });
  if (!sources.ok) return sources;
  const inventory = bookFigures(text, converter, sources.value);
  if (entry) await ports.cache.put(key, { ...entry, figures: inventory }, use);
  return ok(inventory);
}
