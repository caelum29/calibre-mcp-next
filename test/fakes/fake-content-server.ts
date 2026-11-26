// In-memory ContentServer for use-case tests (ADR-0014). Built from the builders in builders.ts;
// the contract suite in test/contracts/ keeps it behaving like the real adapter over the replay
// server, so a use-case test cannot pass on behaviour Calibre does not have (ADR-0015).
import type { ContentServer } from "../../src/app/ports.js";
import type { Book } from "../../src/domain/book.js";
import type { ContentServerError } from "../../src/domain/content-server-error.js";
import type { FtsIndexing } from "../../src/domain/full-text-matches.js";
import type { LibraryInfo } from "../../src/domain/library.js";
import type { PageRequest } from "../../src/domain/search.js";
import { err, ok } from "../../src/domain/result.js";
import { aLibraryInfo } from "./builders.js";

export interface FakeContentServerOptions {
  info?: Partial<LibraryInfo>;
  /** Library IDs with Calibre full-text search enabled. */
  ftsLibraryIds?: string[];
  /** Book count per Library ID; a Library not named here holds none. */
  bookCounts?: Record<string, number>;
  /** Books per Library ID, in Calibre's default order (by title): the fake does not sort. */
  books?: Record<string, Book[]>;
  /**
   * The book ids a search expression matches, per Library ID then expression. The fake cannot
   * evaluate Calibre's search language: an expression not named here matches nothing, and the
   * empty expression matches every Book of the Library.
   */
  matches?: Record<string, Record<string, number[]>>;
  /**
   * Calibre full-text search per Library ID then query: the matching book ids, best first, and
   * each Book's snippets with Calibre's highlight markers. A query not named here matches nothing.
   */
  fullText?: Record<string, Record<string, { bookIds: number[]; snippets?: Record<number, string[]> }>>;
  /** Calibre's full-text indexing progress; default nothing left of nothing. */
  ftsIndexing?: FtsIndexing;
  /** The URL errors carry, as the adapter does. */
  url?: string;
}

/** One `search` call as the fake received it, for tests that check what reached the port. */
export interface SearchCall extends PageRequest {
  libraryId: string;
  query: string;
}

export class FakeContentServer implements ContentServer {
  readonly #info: LibraryInfo;
  readonly #fts: Set<string>;
  readonly #counts: Map<string, number>;
  readonly #books: Map<string, Book[]>;
  readonly #matches: Map<string, Record<string, number[]>>;
  readonly #url: string;
  /** Every `search` call, in order. */
  readonly searches: SearchCall[] = [];
  #failure: ContentServerError | undefined;
  #ftsFailure: ContentServerError | undefined;
  #searchFailure: ContentServerError | undefined;
  readonly #countFailures = new Map<string, ContentServerError>();

  constructor(options: FakeContentServerOptions = {}) {
    this.#info = aLibraryInfo(options.info);
    this.#fts = new Set(options.ftsLibraryIds ?? []);
    this.#counts = new Map(Object.entries(options.bookCounts ?? {}));
    this.#books = new Map(Object.entries(options.books ?? {}));
    this.#matches = new Map(Object.entries(options.matches ?? {}));
    this.#url = options.url ?? "http://localhost:8080";
  }

  /** Make every call fail with this error until `recover()`. */
  failWith(error: ContentServerError): void {
    this.#failure = error;
  }

  /** Make only `ftsEnabled` fail, to see how a use-case copes with one broken call. */
  failFtsWith(error: ContentServerError): void {
    this.#ftsFailure = error;
  }

  /** Make only `search` fail, as Calibre does for an expression it cannot parse. */
  failSearchWith(error: ContentServerError): void {
    this.#searchFailure = error;
  }

  /** Make only `bookCount` of one Library fail. */
  failBookCountWith(libraryId: string, error: ContentServerError): void {
    this.#countFailures.set(libraryId, error);
  }

  /** Make `ftsSearch` and `ftsSnippets` fail, as Calibre does for a query it cannot parse. */
  failFullTextWith(_error: ContentServerError): void {}

  /** Make only `ftsSnippets` of one Book fail, as when Calibre stalls on a large Book. */
  failSnippetsWith(_bookId: number, _error: ContentServerError): void {}

  recover(): void {
    this.#failure = undefined;
    this.#ftsFailure = undefined;
    this.#searchFailure = undefined;
    this.#countFailures.clear();
  }

  libraryInfo() {
    return Promise.resolve(this.#failure ? err(this.#failure) : ok(structuredClone(this.#info)));
  }

  ftsEnabled(libraryId: string) {
    const failure = this.#failure ?? this.#ftsFailure;
    if (failure) return Promise.resolve(err(failure));
    if (!this.#serves(libraryId)) return Promise.resolve(this.#notFound());
    return Promise.resolve(ok(this.#fts.has(libraryId)));
  }

  bookCount(libraryId: string) {
    const failure = this.#failure ?? this.#countFailures.get(libraryId);
    if (failure) return Promise.resolve(err(failure));
    if (!this.#serves(libraryId)) return Promise.resolve(this.#notFound());
    return Promise.resolve(ok(this.#counts.get(libraryId) ?? 0));
  }

  search(libraryId: string, query: string, page: PageRequest) {
    this.searches.push({ libraryId, query, ...page });
    const failure = this.#failure ?? this.#searchFailure;
    if (failure) return Promise.resolve(err(failure));
    if (!this.#serves(libraryId)) return Promise.resolve(this.#notFound());
    const all = (this.#books.get(libraryId) ?? []).map((book) => book.id);
    const matched = query === "" ? all : (this.#matches.get(libraryId)?.[query] ?? []);
    const bookIds = matched.slice(page.offset, page.offset + page.limit);
    return Promise.resolve(ok({ total: matched.length, bookIds }));
  }

  bookSummaries(libraryId: string, ids: readonly number[]) {
    if (this.#failure) return Promise.resolve(err(this.#failure));
    if (!this.#serves(libraryId)) return Promise.resolve(this.#notFound());
    const books = new Map((this.#books.get(libraryId) ?? []).map((book) => [book.id, book]));
    const summaries = ids.flatMap((id) => {
      const book = books.get(id);
      return book ? [{ id, title: book.title, authors: [...book.authors] }] : [];
    });
    return Promise.resolve(ok(summaries));
  }

  book(libraryId: string, id: number) {
    if (this.#failure) return Promise.resolve(err(this.#failure));
    if (!this.#serves(libraryId)) return Promise.resolve(this.#notFound());
    const found = this.#books.get(libraryId)?.find((book) => book.id === id);
    return Promise.resolve(ok(found && structuredClone(found)));
  }

  ftsSearch(_libraryId: string, _query: string) {
    return Promise.resolve(
      err<ContentServerError>({ code: "bad_response", retryable: false, url: this.#url, status: 0 }),
    );
  }

  ftsSnippets(_libraryId: string, _bookId: number, _query: string) {
    return Promise.resolve(
      err<ContentServerError>({ code: "bad_response", retryable: false, url: this.#url, status: 0 }),
    );
  }

  #serves(libraryId: string): boolean {
    return this.#info.libraries.some((l) => l.id === libraryId);
  }

  /** What the Content Server answers for a Library it does not serve: HTTP 404. */
  #notFound() {
    return err<ContentServerError>({ code: "bad_response", retryable: false, url: this.#url, status: 404 });
  }
}
