// Use-case: bring the Index of one Library on (ADR-0060): the Books it does not hold yet, newest first, one at a time
// and each in a transaction of its own. What is done lies in the Index, so a run goes on where the last one stopped.
import type { Book } from "../domain/book/book.js";
import { publicationYear } from "../domain/book/calendar-day.js";
import { selectByQuery } from "../domain/book/query-selection.js";
import { EVERY_HIT } from "../domain/book/search.js";
import { isExtractionError, type ExtractionError } from "../domain/book-text/extraction-error.js";
import { BUILD_CONVERSION_MS, type BookTextRead } from "../domain/book-text/read-limits.js";
import type { ContentServerError } from "../domain/content-server/content-server-error.js";
import { carriesFigures, FIGURE_RULES_VERSION, type Figure } from "../domain/figures/book-figures.js";
import type { IndexError } from "../domain/index-file/index-error.js";
import type {
  BookWithoutFigures,
  IndexRun,
  IndexRunEvent,
  IndexRunRefusal,
  IndexRunStop,
  SkippedBook,
} from "../domain/index-run/index-run.js";
import { bookStems } from "../domain/index-text/book-stems.js";
import { bookChunks, embeddedText } from "../domain/index-text/chunks.js";
import { bookMetadataText } from "../domain/index-text/metadata-text.js";
import { CHUNK_RULES_VERSION } from "../domain/index-text/rules-version.js";
import { err, ok, type Result } from "../domain/kernel/result.js";
import { detectBookLanguage } from "../domain/language/detect.js";
import { stemVersion } from "../domain/language/routing.js";
import type { LibraryPurpose } from "../domain/library/library-choice.js";
import type { ModelRunError } from "../domain/models/model-error.js";
import { bookPlaces } from "../domain/outline/place.js";
import { OUTLINE_RULES_VERSION } from "../domain/outline/rules-version.js";
import type { BookText, BookTextError, BookTextRequest, BookTextSource } from "./ports/book-text.js";
import type { ContentServer } from "./ports/content-server.js";
import type { Embedder, PassageEmbedder } from "./ports/embedder.js";
import type { FigureInventorySource } from "./ports/figure-inventory.js";
import type { BookWriter, IndexedBook, IndexedBooks, WriterClaim } from "./ports/index-store.js";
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

/** One run over the Index of one Library. A Book that fails is named and the run goes on. */
export async function advanceIndex(
  ports: AdvanceIndexPorts,
  request: AdvanceIndexRequest,
): Promise<Result<IndexRun, IndexRunRefusal>> {
  const library = await ports.libraries.resolve({ requested: request.library, purpose: request.purpose });
  if (!library.ok) return library;
  // before the Books are read: without the models there is nothing to do with them
  const passages = await ports.embedder.forPassages();
  if (!passages.ok) return passages;
  const libraryId = library.value;
  const books = await booksToTake(ports, libraryId, request.selection);
  if (!books.ok) return books;
  const { waiting, ...chosen } = books.value;
  const started = { kind: "started", libraryId, ...chosen, waiting: waiting.length } as const;
  // no claim, so that a run with nothing to do makes no Index
  if (waiting.length === 0) {
    request.report?.(started);
    return ok({ libraryId, added: 0, skipped: [], remaining: 0 });
  }
  const claim = ports.writer.claim(libraryId, { writer: request.writer, booksTotal: waiting.length });
  if (!claim.ok) return claim;
  try {
    request.report?.(started);
    return ok(await takeBooks(ports, { request, libraryId, waiting, claim: claim.value, passages: passages.value }));
  } finally {
    claim.value.release();
  }
}

interface BooksToTake {
  /** How many Books the Selection has. */
  selected: number;
  hints: string[];
  /** Those the run takes, newest first. */
  waiting: number[];
}

async function booksToTake(
  { server, indexed }: AdvanceIndexPorts,
  libraryId: string,
  selection: AdvanceIndexRequest["selection"],
): Promise<Result<BooksToTake, ContentServerError | IndexError>> {
  const query = selection?.within ?? "";
  const found = await selectByQuery(server, { libraryId, query, cap: EVERY_HIT, sort: "newest" });
  if (!found.ok) return found;
  const { bookIds, total, hints } = found.value;
  const held = indexed.bookIds(libraryId);
  if (!held.ok && held.error.code !== "index_missing") return held;
  const done = new Set(held.ok && !selection?.again ? held.value : []);
  return ok({ selected: total, hints, waiting: bookIds.filter((id) => !done.has(id)) });
}

/** A run that has its Books, the model and the Writer's claim. */
interface ClaimedRun {
  request: AdvanceIndexRequest;
  libraryId: string;
  waiting: readonly number[];
  claim: WriterClaim;
  passages: PassageEmbedder;
}

async function takeBooks(ports: AdvanceIndexPorts, run: ClaimedRun): Promise<IndexRun> {
  const { request, libraryId, waiting, claim } = run;
  const skipped: SkippedBook[] = [];
  const withoutFigures: BookWithoutFigures[] = [];
  let added = 0;
  const soFar = () => ({
    libraryId,
    added,
    skipped,
    remaining: waiting.length - added - skipped.length,
    ...(withoutFigures.length > 0 && { withoutFigures }),
  });
  for (const [done, bookId] of waiting.entries()) {
    const over = whyOver(ports, request);
    if (over) return { ...soFar(), stopped: over };
    const place = { bookId, number: done + 1, of: waiting.length };
    // one after another: the model takes every core, and a stopped run loses one Book at most
    const made = await madeBook(ports, run, bookId);
    claim.report(place.number);
    if (made.ok) {
      // also after a cancel that came meanwhile: the Book is ready, and a stop keeps every finished one
      const { book, figuresUnread } = made.value;
      const stored = claim.replaceBook(book);
      if (!stored.ok) return { ...soFar(), stopped: stored.error };
      added += 1;
      if (figuresUnread) withoutFigures.push({ bookId, error: figuresUnread });
      const indexed = { kind: "indexed", ...place, chunks: book.chunks.length } as const;
      request.report?.({ ...indexed, ...(figuresUnread && { figuresUnread }) });
    } else {
      const { error } = made;
      if (error.code === "conversion_aborted") return { ...soFar(), stopped: { code: "cancelled" } };
      // a Book cut short by the end of the run did not fail: the next run takes it
      const cut = whyOver(ports, request);
      if (cut) return { ...soFar(), stopped: cut };
      skipped.push({ bookId, error });
      request.report?.({ kind: "skipped", ...place, error });
    }
  }
  return soFar();
}

/** Why no further Book may start; undefined while one may. */
function whyOver({ clock }: AdvanceIndexPorts, { signal, endsAt }: AdvanceIndexRequest): IndexRunStop | undefined {
  if (signal?.aborted) return { code: "cancelled" };
  return endsAt !== undefined && clock.now() >= endsAt ? { code: "time_up" } : undefined;
}

interface MadeBook {
  book: IndexedBook;
  figuresUnread?: ExtractionError | undefined;
}

/** A Book as the Index holds it: read, cut, embedded and stemmed. */
async function madeBook(
  ports: AdvanceIndexPorts,
  { request: { signal, endsAt }, libraryId, passages }: ClaimedRun,
  bookId: number,
): Promise<Result<MadeBook, BookTextError | ModelRunError>> {
  // read before the text: an edit made meanwhile then shows as a newer last_modified
  const book = await ports.server.book(libraryId, bookId);
  if (!book.ok) return book;
  if (!book.value) return err({ code: "book_not_found", id: String(bookId), libraryId });
  const read: BookTextRead =
    endsAt === undefined ? { kind: "build", conversionMs: BUILD_CONVERSION_MS } : { kind: "page", endsAt };
  const text = await ports.texts.bookText({ libraryId, bookId, read, signal });
  if (!text.ok) return text;
  const figures = await figuresOf(ports, text.value, { libraryId, bookId, read, signal });
  if (!figures.ok) return figures;
  const parts = { book: book.value, text: text.value, figures: figures.value.figures };
  const made = await indexedBook(ports, parts, { passages, signal });
  return made.ok ? ok({ book: made.value, figuresUnread: figures.value.unread }) : made;
}

interface FoundFigures {
  figures: readonly Figure[];
  /** Why there are none, when they could not be read. */
  unread?: ExtractionError;
}

/**
 * The Figures whose markers go into the text. None when the programs here cannot read them from the file, as then the
 * Book is still worth finding; a Content Server that gives no file fails the Book, so that the next run tries it again.
 */
async function figuresOf(
  { inventories }: AdvanceIndexPorts,
  { format, textFingerprint }: BookText,
  request: BookTextRequest,
): Promise<Result<FoundFigures, BookTextError>> {
  if (!carriesFigures(format)) return ok({ figures: [] });
  const found = await inventories.figures({ ...request, format });
  if (!found.ok) {
    const { error } = found;
    return isExtractionError(error) && error.code !== "conversion_aborted" ? ok({ figures: [], unread: error }) : found;
  }
  // of another text when the file was replaced in between: its offsets mean nothing here
  const ofThisText = found.value.textFingerprint === textFingerprint;
  return ok({ figures: ofThisText ? (found.value.inventory?.figures ?? []) : [] });
}

interface ReadBook {
  book: Book;
  text: BookText;
  figures: readonly Figure[];
}

async function indexedBook(
  { stemmer }: AdvanceIndexPorts,
  { book, text, figures }: ReadBook,
  { passages, signal }: { passages: PassageEmbedder; signal: AbortSignal | undefined },
): Promise<Result<IndexedBook, ModelRunError>> {
  const { title, authors } = book;
  const language = detectBookLanguage(text.text);
  const places = bookPlaces(text);
  const { countTokens, embedPassages, modelLibrary } = passages;
  const { converter } = text;
  const toCut = { title, authors, language, text: text.text, converter, figures };
  const chunks = await bookChunks(toCut, { countTokens, places });
  const metadata = bookMetadataText(book);
  const vectors = await embedPassages(
    chunks.map((chunk) => embeddedText(book, chunk.text)),
    signal,
  );
  if (!vectors.ok) return vectors;
  // in a run of its own: what stands beside a text moves its vector a little, and an edit embeds this text alone
  const metadataVector = await embedPassages([metadata.text], signal);
  if (!metadataVector.ok) return metadataVector;
  const chunkTexts = chunks.map((chunk) => chunk.text);
  const stems = bookStems({ title, authors, language, metadataText: metadata.text, chunks: chunkTexts }, stemmer);
  return ok({
    bookId: book.id,
    title,
    authors,
    year: publicationYear(book.published) ?? null,
    language,
    format: text.format,
    madeFrom: text.madeFrom,
    textFingerprint: text.textFingerprint,
    versions: {
      textRules: text.textRulesVersion,
      outlineRules: OUTLINE_RULES_VERSION,
      figureRules: FIGURE_RULES_VERSION,
      chunkRules: CHUNK_RULES_VERSION,
      stems: stemVersion(),
      modelLibrary,
    },
    places,
    nameStems: stems.name,
    metadata: {
      ...metadata,
      stems: stems.metadata,
      vector: at(metadataVector.value, 0),
      lastModified: book.lastModified,
    },
    chunks: chunks.map((chunk, i) => ({ ...chunk, stems: at(stems.chunks, i), vector: at(vectors.value, i) })),
  });
}

/** The value at `index`; a missing one is a bug of the model or the stemmer, which answer one for each text. */
function at<T>(values: readonly T[], index: number): T {
  const value = values[index];
  if (value === undefined) throw new Error(`no value for text ${index} of ${values.length}`);
  return value;
}

export const createAdvanceIndex =
  (ports: AdvanceIndexPorts): AdvanceIndex =>
  (request) =>
    advanceIndex(ports, request);
