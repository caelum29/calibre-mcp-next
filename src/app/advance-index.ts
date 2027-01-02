// Use-case: bring the Index of one Library on (ADR-0060): the Books it does not hold yet, newest first, one at a time
// and each in a transaction of its own. What is done lies in the Index, so a run goes on where the last one stopped.
import type { IndexRun, IndexRunEvent, IndexRunRefusal } from "../domain/index-run/index-run.js";
import type { Result } from "../domain/kernel/result.js";
import type { LibraryPurpose } from "../domain/library/library-choice.js";
import type { BookTextSource } from "./ports/book-text.js";
import type { ContentServer } from "./ports/content-server.js";
import type { Embedder } from "./ports/embedder.js";
import type { FigureInventorySource } from "./ports/figure-inventory.js";
import type { BookWriter, IndexedBooks } from "./ports/index-store.js";
import type { LibraryResolver } from "./ports/library-resolver.js";
import type { Stemmer } from "./ports/matching.js";
import type { Clock } from "./ports/runtime.js";

type AdvanceIndexServer = Pick<ContentServer, "book" | "search" | "searchTerms">;

export interface AdvanceIndexPorts {
  server: AdvanceIndexServer;
  libraries: LibraryResolver;
  texts: BookTextSource;
  inventories: FigureInventorySource;
  embedder: Embedder;
  stemmer: Stemmer;
  indexed: IndexedBooks;
  writer: BookWriter;
  clock: Clock;
}

export interface AdvanceIndexRequest {
  /** Library ID or display name. */
  library?: string | undefined;
  /** A `write` must name its Library when several are served. */
  purpose: LibraryPurpose;
  /** The Books to take, by a Search expression; `again` takes also those the Index holds. Omitted = every Book. */
  selection?: { within: string; again?: boolean | undefined } | undefined;
  /** What the Writer's claim tells others, such as `index build`. */
  writer: string;
  /** When the run must end, on the server's clock; omitted = when every Book is done. */
  endsAt?: number | undefined;
  signal?: AbortSignal | undefined;
  report?: ((event: IndexRunEvent) => void) | undefined;
}

export type AdvanceIndex = (request: AdvanceIndexRequest) => Promise<Result<IndexRun, IndexRunRefusal>>;

/** DI token for {@link AdvanceIndex}. */
export const ADVANCE_INDEX = Symbol("AdvanceIndex");

/** One run over the Index of one Library. */
export function advanceIndex(
  _ports: AdvanceIndexPorts,
  _request: AdvanceIndexRequest,
): Promise<Result<IndexRun, IndexRunRefusal>> {
  throw new Error("not implemented");
}

export const createAdvanceIndex =
  (ports: AdvanceIndexPorts): AdvanceIndex =>
  (request) =>
    advanceIndex(ports, request);
