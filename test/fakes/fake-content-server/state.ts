// The state every part of FakeContentServer shares: the Libraries it serves, the Books it holds, the
// one failure that fails every call, and the answers Calibre gives before any capability runs.
// The parts extend it one after the other (ADR-0046), so a read after a write sees the write (ADR-0025).
import type { Book } from "../../../src/domain/book/book.js";
import type { ContentServerError } from "../../../src/domain/content-server/content-server-error.js";
import type { WriteAccess } from "../../../src/domain/content-server/write-access.js";
import type { CustomColumn } from "../../../src/domain/library/custom-column.js";
import type { LibraryInfo } from "../../../src/domain/library/library.js";
import { err } from "../../../src/domain/kernel/result.js";
import { aLibraryInfo } from "../builders.js";
import { itemSearch } from "../category-items.js";
import { steppingNow } from "../last-modified.js";
import { duplicateSearchIds } from "./duplicate-search.js";

/** A Book the fake holds: a Book as read, its author sort included (#524). */
export type FakeBook = Book;

/** The options every part of the fake reads: what the Content Server is, serves and holds. */
export interface FakeStateOptions {
  info?: Partial<LibraryInfo>;
  /** Library IDs with Calibre full-text search enabled. */
  ftsLibraryIds?: string[];
  /** Custom columns per Library ID, in Calibre's order (#399); a Library not named here has none. */
  customColumns?: Record<string, CustomColumn[]>;
  /**
   * Books per Library ID, in Calibre's default order (by title): the fake does not sort them by title.
   * A search sorts them as Calibre does by any Field they hold (#392, sort-books.ts).
   */
  books?: Record<string, FakeBook[]>;
  /**
   * The book ids a search expression matches, per Library ID then expression. The fake cannot
   * evaluate Calibre's search language: an expression not named here matches nothing, except
   * `title:"…"` and `identifiers:isbn:…` searches (#802), the exact search of a Category item,
   * alone or with a query (#240), `id:>=N` (#575), and the empty expression, which matches every
   * Book of the Library.
   */
  matches?: Record<string, Record<string, number[]>>;
  /** The URL errors carry, as the adapter does. */
  url?: string;
  /** What the Write access probe finds (#223); Calibre accepts writes when absent. */
  writeAccess?: WriteAccess;
  /**
   * The time of each write, in ms since 1970: the `lastModified` of the Books it changes (#290). A test
   * that sets it keeps it later than its Books'. By default each write is one second after the last.
   */
  now?: () => number;
}

/** An option's record as a Map, so a key such as `valueOf` finds no Object.prototype member. */
export const mapOf = <V>(record: Record<string, V> | undefined): Map<string, V> =>
  new Map(Object.entries(record ?? {}));

/** The base of the fake's parts: shared state and the failure that fails every call until `recover()`. */
export class FakeContentServerState {
  protected readonly info: LibraryInfo;
  protected readonly url: string;
  protected readonly books: Map<string, FakeBook[]>;
  protected readonly namedMatches: Map<string, Record<string, number[]>>;
  protected readonly columns: Map<string, CustomColumn[]>;
  protected readonly ftsLibraryIds: Set<string>;
  protected readonly accessProbe: WriteAccess;
  protected readonly clock: () => number;
  protected failure: ContentServerError | undefined;

  constructor(options: FakeStateOptions = {}) {
    this.info = aLibraryInfo(options.info);
    this.url = options.url ?? "http://localhost:8080";
    this.books = mapOf(options.books);
    this.namedMatches = mapOf(options.matches);
    this.columns = mapOf(options.customColumns);
    this.ftsLibraryIds = new Set(options.ftsLibraryIds ?? []);
    this.accessProbe = options.writeAccess ?? { access: "allowed" };
    this.clock = options.now ?? steppingNow();
  }

  /** Make every call fail with this error until `recover()`. */
  failWith(error: ContentServerError): void {
    this.failure = error;
  }

  recover(): void {
    this.failure = undefined;
  }

  protected serves(libraryId: string): boolean {
    return this.info.libraries.some((l) => l.id === libraryId);
  }

  /** What the Content Server answers for a Library it does not serve: HTTP 404. */
  protected notFound() {
    return err<ContentServerError>({ code: "bad_response", retryable: false, url: this.url, status: 404 });
  }

  /** What Calibre answers to a command that is not `readonly` without write access: 403 with its reason (#177). */
  protected writeAccessDenied() {
    if (this.accessProbe.access !== "refused") return undefined;
    return err<ContentServerError>({
      code: "write_access_denied",
      retryable: false,
      url: this.url,
      reason: this.accessProbe.reason,
    });
  }

  /** What Calibre answers before it runs `annotations` or `notes`: a failure, 404, 403 without write access, a bad query. */
  protected refuseCommand(libraryId: string, query: string | undefined, ownFailure: ContentServerError | undefined) {
    const failure = this.failure ?? ownFailure;
    if (failure) return err(failure);
    if (!this.serves(libraryId)) return this.notFound();
    // The command is not `readonly`: Calibre refuses it as it refuses a write (#177).
    const denied = this.writeAccessDenied();
    if (denied) return denied;
    if (query !== undefined && (query.match(/"/g) ?? []).length % 2 === 1) {
      const reason = `Failed to parse search query: ${query} with error: unterminated string`;
      return err<ContentServerError>({ code: "invalid_query", retryable: false, url: this.url, query, reason });
    }
    return undefined;
  }

  /** The ids of every Book an expression finds: named in the options, all, or a Category item's. */
  protected matched(libraryId: string, query: string): number[] {
    const books = this.books.get(libraryId) ?? [];
    if (query === "") return books.map((book) => book.id);
    // A Map, so an expression such as `valueOf` finds no Object.prototype member.
    const named = mapOf(this.namedMatches.get(libraryId));
    const answered =
      named.get(query) ?? idsFrom(books, query) ?? withUuids(books, query) ?? duplicateSearchIds(books, query);
    return answered ?? itemSearch(books, query, (limit) => this.matched(libraryId, limit));
  }
}

/** The ids of `id:>=N`, computed so that it finds the Books a test added; undefined for any other expression. */
function idsFrom(books: readonly FakeBook[], query: string): number[] | undefined {
  const from = /^id:>=(\d+)$/.exec(query)?.[1];
  if (from === undefined) return undefined;
  return books.flatMap((book) => (book.id >= Number(from) ? [book.id] : []));
}

/** The ids of `uuid:"=…"`, alone or joined with `or`, in shelf order; undefined for any other expression. */
function withUuids(books: readonly FakeBook[], query: string): number[] | undefined {
  const uuids = new Set(query.split(" or ").map((term) => /^uuid:"=([\da-f-]+)"$/.exec(term)?.[1]));
  if (uuids.has(undefined)) return undefined;
  return books.flatMap((book) => (uuids.has(book.uuid) ? [book.id] : []));
}
