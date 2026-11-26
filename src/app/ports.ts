// Ports: what use-cases need from the outside world, as interfaces. Adapters in src/adapters/
// implement them; the composition root (src/app.module.ts) binds one to the other through the
// DI tokens below. Tokens are plain symbols, so app/ stays free of the framework.
import type { Book, BookSummary } from "../domain/book.js";
import type { BookNotFound } from "../domain/book-details.js";
import type { BookOutlineView } from "../domain/book-outline.js";
import type { LibraryNotFound } from "../domain/library-choice.js";
import type { ContentServerError } from "../domain/content-server-error.js";
import type { ExtractionError } from "../domain/extraction-error.js";
import type { FtsMatches } from "../domain/full-text-matches.js";
import type { LibraryInfo } from "../domain/library.js";
import type { OffsetMap } from "../domain/normalise/offset-map.js";
import type { TextMatch } from "../domain/passages.js";
import type { DetectOptions } from "../domain/structure/chapters.js";
import type { Result } from "../domain/result.js";
import type { PatternTimeout, SafeRegex } from "../domain/safe-regex.js";
import type { PageRequest, SearchPage } from "../domain/search.js";
import type { ContentServerRetry } from "../domain/content-server-retry.js";
import type { ServerSnapshot } from "../domain/recent-errors.js";
import type { ToolCallRecord } from "../domain/tool-call.js";
import type { WireEvents } from "../domain/wire-frames.js";

/** Facts about the running server process. */
export interface RuntimeInfo {
  serverName(): string;
  serverVersion(): string;
  nodeVersion(): string;
  /** Milliseconds since the process started. */
  uptimeMs(): number;
}

/** DI token for {@link RuntimeInfo}: inject with `@Inject(RUNTIME_INFO)`. */
export const RUNTIME_INFO = Symbol("RuntimeInfo");

/** What the Content Server adapter needs to know: where to call, how to log in, how patient to be. */
export interface ContentServerSettings {
  /** Base URL of the Content Server, `http://` or `https://`. */
  serverUrl: string;
  /** Login; both set means digest or basic auth, either unset means anonymous (ADR-0007). */
  username?: string;
  password?: string;
  /** Per-request timeout. */
  requestTimeoutMs: number;
  /** Extra attempts for an idempotent GET after a timeout, connection error or 5xx. */
  maxRetries: number;
  /** Base of the exponential backoff between attempts; jitter is added. */
  retryBaseDelayMs: number;
  /** Budget for one call including retries; kept below the MCP client's own timeout. */
  totalDeadlineMs: number;
}

/** Everything the server reads from its environment. */
export interface Settings extends ContentServerSettings {
  /** The Write gate (ADR-0009): write tools exist only when this is on. */
  writeEnabled: boolean;
}

/** DI token for {@link Settings}. */
export const SETTINGS = Symbol("Settings");

/**
 * The Calibre Content Server, as far as the Read slice needs it. Expected failures come back as
 * {@link ContentServerError} values (ADR-0016), never as throws.
 */
export interface ContentServer {
  /** The Libraries it serves, its version and the login scheme that worked. */
  libraryInfo(): Promise<Result<LibraryInfo, ContentServerError>>;
  /** Whether Calibre full-text search is enabled for a Library. */
  ftsEnabled(libraryId: string): Promise<Result<boolean, ContentServerError>>;
  /** How many Books a Library holds. */
  bookCount(libraryId: string): Promise<Result<number, ContentServerError>>;
  /**
   * The Books a Calibre search expression matches, one page of their ids in Calibre's default
   * order (by title), plus the total. The expression goes to Calibre unchanged; an empty one
   * matches every Book.
   */
  search(libraryId: string, query: string, page: PageRequest): Promise<Result<SearchPage, ContentServerError>>;
  /** Title and authors of the Books with these ids, in the order given; an id no Book has is left out. */
  bookSummaries(libraryId: string, ids: readonly number[]): Promise<Result<BookSummary[], ContentServerError>>;
  /** Every Field and Format of one Book; undefined when the Library has no Book with that id. */
  book(libraryId: string, id: number): Promise<Result<Book | undefined, ContentServerError>>;
  /** The bytes of one Format file of a Book (`format` in any case); a missing Format is a 404 `bad_response`. */
  formatFile(libraryId: string, id: number, format: string): Promise<Result<Uint8Array, ContentServerError>>;
  /**
   * Calibre full-text search: the Books whose text matches an FTS5 query, best first, each once.
   * Fails with `fts_disabled` when the Library has full-text search off, `invalid_query` when
   * Calibre cannot parse the query.
   */
  ftsSearch(libraryId: string, query: string): Promise<Result<FtsMatches, ContentServerError>>;
  /**
   * Snippets of one Book's text around the matches of the same query, each match between the
   * CALIBRE_HIGHLIGHT markers; an empty list when the Book has none.
   */
  ftsSnippets(libraryId: string, bookId: number, query: string): Promise<Result<string[], ContentServerError>>;
}

/** DI token for {@link ContentServer}. */
export const CONTENT_SERVER = Symbol("ContentServer");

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
 * The directory for everything this server persists between runs (ADR-0019): the Book text cache
 * now, the server log and the Index later. Adapters write under it; use-cases never see a path.
 */
export interface DataDir {
  /** Absolute path; it may not exist yet, the first writer creates it. */
  root(): string;
}

/** DI token for {@link DataDir}. */
export const DATA_DIR = Symbol("DataDir");

/** What a cached Book text is keyed by: a changed Book (new `last_modified`) is a miss, never a stale hit. */
export interface TextCacheKey {
  libraryId: string;
  bookId: number;
  /** Lower case. */
  format: string;
  lastModified: string;
}

/** A normalised Book text as the cache keeps it. */
export interface CachedText {
  format: string;
  text: string;
  offsetMap: OffsetMap;
  converter: string;
}

/**
 * Book text that survives restarts (ADR-0019), evicted least recently used first above a total
 * size. Best effort: an unreadable entry is a miss, and a failed write loses nothing but time.
 */
export interface TextCache {
  get(key: TextCacheKey): Promise<CachedText | undefined>;
  put(key: TextCacheKey, entry: CachedText): Promise<void>;
}

/** DI token for {@link TextCache}. */
export const TEXT_CACHE = Symbol("TextCache");

/** Which Book text to get: a Library ID (already chosen), a book id, a Format to prefer. */
export interface BookTextRequest {
  libraryId: string;
  bookId: number;
  /** A Format to prefer; when the Book lacks it, the usual preference order decides. */
  format?: string | undefined;
}

/** The Book text of one Format, normalised, with its Offset map back to the converter's output. */
export interface BookText extends CachedText {
  /** True when it came from the cache, not from a conversion. */
  cached: boolean;
}

/** Every way getting a Book text can fail, each a value with its ErrorCode. */
export type BookTextError = ContentServerError | BookNotFound | ExtractionError;

/**
 * The Book text every Read use-case that reads inside a Book shares (ADR-0019): read, outline and
 * search inside a Book depend on this port, never on each other.
 */
export interface BookTextSource {
  bookText(request: BookTextRequest): Promise<Result<BookText, BookTextError>>;
}

/** DI token for {@link BookTextSource}. */
export const BOOK_TEXT_SOURCE = Symbol("BookTextSource");

/** Up to `maxMatches` matches of a regex in a text, and whether there were more. */
export interface RegexScan {
  matches: TextMatch[];
  more: boolean;
}

/**
 * Runs a user's regex over a Book text under a time limit, so no pattern can stall the server
 * (calibre-mcp #637). Only patterns from compileSafeRegex reach it.
 */
export interface RegexScanner {
  scan(regex: SafeRegex, text: string, maxMatches: number): Result<RegexScan, PatternTimeout>;
}

/** DI token for {@link RegexScanner}. */
export const REGEX_SCANNER = Symbol("RegexScanner");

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

/** Which Book to outline. */
export interface BookOutlineRequest {
  /** Library ID or display name; omitted = the default one. */
  library?: string | undefined;
  id: number;
  /** A Format to prefer; when the Book lacks it, the usual preference order decides. */
  format?: string | undefined;
}

/** Every way getting an Outline can fail, each a value with its ErrorCode. */
export type BookOutlineError = BookTextError | LibraryNotFound;

/** The Outline of one Book (#22): the getBookOutline use-case behind a token, for the tool. */
export interface BookOutlineSource {
  outline(request: BookOutlineRequest): Promise<Result<BookOutlineView, BookOutlineError>>;
}

/** DI token for {@link BookOutlineSource}. */
export const BOOK_OUTLINE_SOURCE = Symbol("BookOutlineSource");

/** Reduces a word to its stem, so inflections of one word compare equal. */
export interface Stemmer {
  /** The stem of one lowercased word; a word it has no rules for comes back unchanged. */
  stem(lowerWord: string): string;
}

/** DI token for {@link Stemmer}. */
export const STEMMER = Symbol("Stemmer");

/** Fresh random values the model cannot predict, such as the nonce of an Untrusted fence. */
export interface NonceSource {
  /** A new nonce: 32 lower-case hex digits, different on every call. */
  nonce(): string;
}

/** DI token for {@link NonceSource}. */
export const NONCE_SOURCE = Symbol("NonceSource");

/**
 * The Server log's events (ADR-0020): one method per event, never a free-form message, so the
 * `msg` an agent greps for stays stable. Written by the tool call interceptor; use-cases never write it.
 */
export interface ServerLog extends WireEvents {
  /** Run one tool call: every line written while `fn` runs carries `tool` and a fresh `call` id. */
  withCall<T>(tool: string, fn: () => Promise<T>): Promise<T>;
  /** The `tool call` line that closes the call in progress, at the level its outcome calls for. */
  toolCallEnded(record: ToolCallRecord): void;
  /** `cs retry`: a Content Server request failed and will be tried again. */
  contentServerRetry(event: ContentServerRetry): void;
  /** `cs gave up`: the attempts or the deadline ran out. */
  contentServerGaveUp(event: ContentServerRetry): void;
  /** What calibre_status shows about this process: Recent errors, retries, log file, pid, uptime. */
  snapshot(): ServerSnapshot;
}

/** DI token for {@link ServerLog}. */
export const SERVER_LOG = Symbol("ServerLog");

/** What the declared tool schemas say, for summaries that must not guess (ADR-0020). */
export interface ToolSchemas {
  /** The parameters of `tool` whose values form a closed set; none for an unknown tool. */
  enumKeys(tool: string): ReadonlySet<string>;
}

/** DI token for {@link ToolSchemas}. */
export const TOOL_SCHEMAS = Symbol("ToolSchemas");

/**
 * DI tokens of the ports that change a Library. A port either reads or writes, so a tool with
 * `readOnlyHint: true` must never reach one of these (ADR-0008); test/catalog/read-only.test.ts
 * checks it. A write port's token is listed here when the port is declared. None exist yet.
 */
export const WRITE_PORTS: readonly symbol[] = [];
