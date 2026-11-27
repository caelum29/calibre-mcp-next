// Ports of the Content Server adapter (src/adapters/content-server/): every Calibre call, reads and
// writes, goes over its HTTP (ADR-0002). The composition root binds the adapter to the token below.
import type { Book, BookSummary } from "../../domain/book/book.js";
import type { PageRequest, SearchPage } from "../../domain/book/search.js";
import type { ContentServerError } from "../../domain/content-server/content-server-error.js";
import type { FtsMatches } from "../../domain/full-text/full-text-matches.js";
import type { Result } from "../../domain/kernel/result.js";
import type { LibraryInfo } from "../../domain/library/library.js";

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

/**
 * DI tokens of the ports that change a Library. A port either reads or writes, so a tool with
 * `readOnlyHint: true` must never reach one of these (ADR-0008); test/catalog/read-only.test.ts
 * checks it. A write port's token is listed here when the port is declared. None exist yet; every
 * write goes over the Content Server (ADR-0002), so they are declared in this file.
 */
export const WRITE_PORTS: readonly symbol[] = [];
