// In-memory ContentServer for use-case tests (ADR-0014). Built from the builders in builders.ts;
// the contract suites in test/contracts/ keep it behaving like the real adapter over the replay
// server, so a use-case test cannot pass on behaviour Calibre does not have (ADR-0015). It is the
// write port too, with state: a read after a write sees it (ADR-0025).
import { isDeepStrictEqual } from "node:util";
import type { ContentServer, ContentServerWrites, SetFieldsCall } from "../../src/app/ports/content-server.js";
import type { AnnotationSearch, StoredAnnotation } from "../../src/domain/annotations/annotation.js";
import type { ItemNote, Note, NoteRef } from "../../src/domain/notes/note.js";
import type { Book, BookCover, SettableFields, BookSummaryRecord } from "../../src/domain/book/book.js";
import type { DataFile } from "../../src/domain/book/book-files.js";
import {
  templateSearchRefused,
  unknownSortField,
  type ContentServerError,
} from "../../src/domain/content-server/content-server-error.js";
import { probeFailed, type WriteAccess } from "../../src/domain/content-server/write-access.js";
import type { FtsIndexing, InvalidWithin } from "../../src/domain/full-text/full-text-matches.js";
import type { Category, CategoryItemsPage, CategoryPageRequest } from "../../src/domain/library/category.js";
import type { CustomColumn } from "../../src/domain/library/custom-column.js";
import {
  METADATA_LOOKUP_SINCE,
  type LookupQuery,
  type MetadataLookup,
} from "../../src/domain/curation/metadata-lookup.js";
import { isKnownOlder } from "../../src/domain/content-server/calibre-version.js";
import type { LibraryInfo } from "../../src/domain/library/library.js";
import { DEFAULT_BOOK_SORT, type PageRequest, type SearchPage } from "../../src/domain/book/search.js";
import { sortTerms } from "../../src/domain/book/sort.js";
import { expressionTokens, isTemplateSearch } from "../../src/domain/book/search-expression.js";
import { STANDARD_SEARCH_TERMS } from "../../src/domain/book/search-hints.js";
import { err, ok, type Result } from "../../src/domain/kernel/result.js";
import type { CategoryItemChange } from "../../src/domain/write/category-item-change.js";
import type { FieldChanges } from "../../src/domain/write/field-values.js";
import { storedFieldsOf } from "../../src/domain/write/book-update.js";
import type { NamedBook, UploadAnswer, UploadFile } from "../../src/domain/write/upload.js";
import { aBook, aLibraryInfo } from "./builders.js";
import { applyChanges } from "./apply-changes.js";
import { changeItem, itemSearch, respellItems } from "./category-items.js";
import { stampChanged, steppingNow } from "./last-modified.js";
import { sortedIds, type HeldLibrary } from "./sort-books.js";

/** A Book the fake holds: Calibre's `author_sort` besides, which only the summaries give (#458). */
export type FakeBook = Book & Pick<BookSummaryRecord, "authorSort">;

export interface FakeContentServerOptions {
  info?: Partial<LibraryInfo>;
  /** Library IDs with Calibre full-text search enabled. */
  ftsLibraryIds?: string[];
  /** Book count per Library ID; a Library not named here holds none. */
  bookCounts?: Record<string, number>;
  /** Custom columns per Library ID, in Calibre's order (#399); a Library not named here has none. */
  customColumns?: Record<string, CustomColumn[]>;
  /**
   * Books per Library ID, in Calibre's default order (by title): the fake does not sort them by title.
   * A search sorts them as Calibre does by any Field they hold (#392, sort-books.ts).
   */
  books?: Record<string, FakeBook[]>;
  /**
   * The book ids a search expression matches, per Library ID then expression. The fake cannot
   * evaluate Calibre's search language: an expression not named here matches nothing, except the
   * exact search of a Category item, alone or with a query (#240), and the empty expression, which
   * matches every Book of the Library.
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
  /**
   * File bytes per {@link formatFileKey}. A Format a Book lists but that is not named here is the
   * UTF-8 of "<FORMAT> of book <id>"; a Format the Book does not list is Calibre's 404.
   */
  files?: Record<string, Uint8Array>;
  /** Cover thumbnails per {@link coverKey}; a Book not named here has no cover. */
  covers?: Record<string, BookCover>;
  /** Data files per Library ID then book id (#183); a Book not named here has none. */
  dataFiles?: Record<string, Record<number, DataFile[]>>;
  /**
   * Title and authors Calibre reads from an uploaded file, by file name, and the identifiers it
   * stores from the file's embedded metadata. A file not named here is read as Calibre reads one
   * without metadata: its name without the extension, by "Unknown".
   */
  uploads?: Record<string, UploadedMetadata>;
  /**
   * Annotations per Library ID, newest first as Calibre's `get` lists them (#180). A removed one is
   * kept as Calibre stores it; Calibre itself leaves those out, the fake hands them over.
   */
  annotations?: Record<string, StoredAnnotation[]>;
  /**
   * The ids of the Annotations a query finds, best first, per Library ID then query. A query not named
   * here finds none, and one with an unclosed `"` is refused, as Calibre's full-text search refuses it.
   */
  annotationSearches?: Record<string, Record<string, number[]>>;
  /**
   * The Category items per Library ID that a Note call can find (#181), each with its whole Note as plain
   * text, "" for an item without one. A search finds the items whose name and Note hold every word of the
   * query, in any case, and gives `excerpt` as the hit's text, the whole Note when absent.
   */
  notes?: Record<string, FakeNote[]>;
  /**
   * The Categories per Library ID (#182), in the order Calibre lists them, A to Z by display name. A
   * Category with `listed: false` answers `categoryItems` but is not in `categories`, as Calibre does
   * for `formats`.
   */
  categories?: Record<string, FakeCategory[]>;
  /**
   * What Calibre's metadata sources find per Library ID (#457), each for one Book and query. A lookup
   * not named here finds nothing.
   */
  lookups?: Record<string, FakeLookup[]>;
  /** What the Write access probe finds (#223); Calibre accepts writes when absent. */
  writeAccess?: WriteAccess;
  /**
   * The time of each write, in ms since 1970: the `lastModified` of the Books it changes (#290). A test
   * that sets it keeps it later than its Books'. By default each write is one second after the last.
   */
  now?: () => number;
}

/** One metadata lookup the fake answers (#457): the Book, the query exactly as sent, and what it finds. */
export interface FakeLookup {
  bookId: number;
  query: LookupQuery;
  found: MetadataLookup;
}

/** What Calibre reads from an uploaded file: its answer's title and authors, plus stored identifiers. */
export interface UploadedMetadata extends NamedBook {
  identifiers?: Record<string, string>;
}

/** Key of {@link FakeContentServerOptions.files}: Library ID, book id and upper-case Format. */
export const formatFileKey = (libraryId: string, id: number, format: string): string =>
  `${libraryId}/${id}/${format.toUpperCase()}`;

/** Key of {@link FakeContentServerOptions.covers}: Library ID and book id. */
export const coverKey = (libraryId: string, id: number): string => `${libraryId}/${id}`;

/** One `search` call as the fake received it, for tests that check what reached the port. */
export interface SearchCall extends PageRequest {
  libraryId: string;
  query: string;
}

/** One write as the fake received it, for tests that check what reached the write port. */
export interface WriteCall {
  method: keyof ContentServerWrites;
  libraryId: string;
  bookId: number;
  changes: FieldChanges;
}

/** One `addBook` call as the fake received it. */
export interface UploadCall {
  libraryId: string;
  name: string;
  allowDuplicate: boolean;
}

/** A failure the next call of one write method returns, applied first or not. */
interface PlannedFailure {
  error: ContentServerError;
  /** The write reached Calibre and was applied before its answer was lost. */
  afterApplying: boolean;
}

export class FakeContentServer implements ContentServer, ContentServerWrites {
  readonly #info: LibraryInfo;
  readonly #fts: Set<string>;
  readonly #counts: Map<string, number>;
  readonly #books: Map<string, FakeBook[]>;
  readonly #matches: Map<string, Record<string, number[]>>;
  readonly #url: string;
  readonly #files: Map<string, Uint8Array>;
  readonly #covers: Map<string, BookCover>;
  readonly #fullText: Map<string, Record<string, { bookIds: number[]; snippets?: Record<number, string[]> }>>;
  readonly #indexing: FtsIndexing;
  #fullTextFailure: ContentServerError | undefined;
  readonly #snippetFailures = new Map<number, ContentServerError>();
  /** Every `search` call, in order. */
  readonly searches: SearchCall[] = [];
  #failure: ContentServerError | undefined;
  #coverFailure: ContentServerError | undefined;
  #summariesFailure: ContentServerError | undefined;
  /** Every `coverThumbnail` call, as its {@link coverKey}, in order. */
  readonly coverCalls: string[] = [];
  readonly #dataFiles: Map<string, Record<number, DataFile[]>>;
  #dataFilesFailure: ContentServerError | undefined;
  /** Every `dataFiles` call, as its {@link coverKey}, in order. */
  readonly dataFileCalls: string[] = [];
  #ftsFailure: ContentServerError | undefined;
  #searchFailure: ContentServerError | undefined;
  #downloadFailure: ContentServerError | undefined;
  #bookFailure: ContentServerError | undefined;
  /** Every `formatFile` call, as its {@link formatFileKey}, in order. */
  readonly downloads: string[] = [];
  readonly #countFailures = new Map<string, ContentServerError>();
  readonly #customColumns: Map<string, CustomColumn[]>;
  #searchTermsFailure: ContentServerError | undefined;
  /** Every `searchTerms` call, as its Library ID, in order. */
  readonly searchTermCalls: string[] = [];
  readonly #columnFailures = new Map<string, ContentServerError>();
  /** Every write, in order. */
  readonly writes: WriteCall[] = [];
  readonly #nextFailures = new Map<keyof ContentServerWrites, PlannedFailure>();
  /** Every `addBook` call, in order. */
  readonly uploads: UploadCall[] = [];
  /** Every `deleteBooks` call, in order. */
  readonly deletions: { libraryId: string; bookIds: number[] }[] = [];
  /** Every `changeCategoryItem` call, in order. */
  readonly itemChanges: ({ libraryId: string } & CategoryItemChange)[] = [];
  #nextItemCount: number | undefined;
  readonly #uploadMetadata: Map<string, UploadedMetadata>;
  readonly #annotations: Map<string, StoredAnnotation[]>;
  readonly #annotationSearches: Map<string, Record<string, number[]>>;
  #annotationsFailure: ContentServerError | undefined;
  readonly #notes: Map<string, FakeNote[]>;
  #notesFailure: ContentServerError | undefined;
  #noteFailure: ContentServerError | undefined;
  /** Every Note search and every one-item Note call, in order. */
  readonly noteCalls: ({ libraryId: string } & ({ query: string } | NoteRef))[] = [];
  /** Every `annotations` call, in order. */
  readonly annotationCalls: ({ libraryId: string } & AnnotationSearch)[] = [];
  readonly #writeAccess: WriteAccess;
  readonly #lookups: Map<string, FakeLookup[]>;
  readonly #now: () => number;
  readonly #categories: Map<string, FakeCategory[]>;
  #categoriesFailure: ContentServerError | undefined;
  readonly #categoryItemsFailures = new Map<string, ContentServerError>();
  /** Every `categoryItems` call, in order. */
  readonly categoryCalls: ({ libraryId: string; category: string } & CategoryPageRequest)[] = [];
  /** The Library ID of every Write access probe, in order. */
  readonly writeAccessProbes: string[] = [];

  constructor(options: FakeContentServerOptions = {}) {
    this.#info = aLibraryInfo(options.info);
    this.#fts = new Set(options.ftsLibraryIds ?? []);
    this.#counts = new Map(Object.entries(options.bookCounts ?? {}));
    this.#customColumns = mapOf(options.customColumns);
    this.#books = new Map(Object.entries(options.books ?? {}));
    this.#matches = new Map(Object.entries(options.matches ?? {}));
    this.#url = options.url ?? "http://localhost:8080";
    this.#files = new Map(Object.entries(options.files ?? {}));
    this.#covers = new Map(Object.entries(options.covers ?? {}));
    this.#fullText = new Map(Object.entries(options.fullText ?? {}));
    this.#indexing = options.ftsIndexing ?? { left: 0, total: 0 };
    this.#uploadMetadata = new Map(Object.entries(options.uploads ?? {}));
    this.#annotations = mapOf(options.annotations);
    this.#annotationSearches = mapOf(options.annotationSearches);
    this.#notes = mapOf(options.notes);
    this.#writeAccess = options.writeAccess ?? { access: "allowed" };
    this.#lookups = mapOf(options.lookups);
    this.#now = options.now ?? steppingNow();
    this.#categories = mapOf(options.categories);
    this.#dataFiles = mapOf(options.dataFiles);
  }

  /** Make only `categories` fail, as a request that times out does. */
  failCategoriesWith(error: ContentServerError): void {
    this.#categoriesFailure = error;
  }

  /** Make only `categoryItems` of one Category fail, by its lookup name. */
  failCategoryItemsWith(category: string, error: ContentServerError): void {
    this.#categoryItemsFailures.set(category, error);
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

  /** Make only `bookSummaries` fail, while library info still answers. */
  failSummariesWith(error: ContentServerError): void {
    this.#summariesFailure = error;
  }

  /** Make only `coverThumbnail` fail, as a slow cover does. */
  failCoverWith(error: ContentServerError): void {
    this.#coverFailure = error;
  }

  /** Make only `annotations` fail, as an older Calibre without the command does. */
  failAnnotationsWith(error: ContentServerError): void {
    this.#annotationsFailure = error;
  }

  /** Make only the Note search fail, as an older Calibre without the `notes` command does. */
  failNotesWith(error: ContentServerError): void {
    this.#notesFailure = error;
  }

  /** Make only one item's Note fail, as a request that times out does. */
  failNoteWith(error: ContentServerError): void {
    this.#noteFailure = error;
  }

  /** Make only `dataFiles` fail, as a Calibre that refuses the request does. */
  failDataFilesWith(error: ContentServerError): void {
    this.#dataFilesFailure = error;
  }

  /** Make only `formatFile` fail, as a download that times out does. */
  failDownloadWith(error: ContentServerError): void {
    this.#downloadFailure = error;
  }

  /** Make only `book` fail, as a Book lookup that times out after library info answered. */
  failBookWith(error: ContentServerError): void {
    this.#bookFailure = error;
  }

  /** Make only `bookCount` of one Library fail. */
  failBookCountWith(libraryId: string, error: ContentServerError): void {
    this.#countFailures.set(libraryId, error);
  }

  /** Make only `customColumns` of one Library fail, while its Book count still answers. */
  failCustomColumnsWith(libraryId: string, error: ContentServerError): void {
    this.#columnFailures.set(libraryId, error);
  }

  /** Make `searchTerms` fail, while searches still answer. */
  failSearchTermsWith(error: ContentServerError): void {
    this.#searchTermsFailure = error;
  }

  /** Make `ftsSearch` and `ftsSnippets` fail, as Calibre does for a query it cannot parse. */
  failFullTextWith(error: ContentServerError): void {
    this.#fullTextFailure = error;
  }

  /** Make only `ftsSnippets` of one Book fail, as when Calibre stalls on a large Book. */
  failSnippetsWith(bookId: number, error: ContentServerError): void {
    this.#snippetFailures.set(bookId, error);
  }

  /**
   * Make the next call of one write method fail with `error`. `afterApplying: true` applies the
   * write first, as when Calibre applied it and the connection dropped before its answer came.
   */
  failNext(
    method: keyof ContentServerWrites,
    error: ContentServerError,
    options: { afterApplying?: boolean } = {},
  ): void {
    this.#nextFailures.set(method, { error, afterApplying: options.afterApplying ?? false });
  }

  /** Make the next `changeCategoryItem` report this count, as when a Book gained the item in between. */
  answerNextItemChange(changed: number): void {
    this.#nextItemCount = changed;
  }

  recover(): void {
    this.#failure = undefined;
    this.#ftsFailure = undefined;
    this.#searchFailure = undefined;
    this.#downloadFailure = undefined;
    this.#dataFilesFailure = undefined;
    this.#coverFailure = undefined;
    this.#summariesFailure = undefined;
    this.#bookFailure = undefined;
    this.#countFailures.clear();
    this.#columnFailures.clear();
    this.#fullTextFailure = undefined;
    this.#snippetFailures.clear();
    this.#annotationsFailure = undefined;
    this.#notesFailure = undefined;
    this.#noteFailure = undefined;
    this.#categoriesFailure = undefined;
    this.#categoryItemsFailures.clear();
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

  customColumns(libraryId: string) {
    const failure = this.#failure ?? this.#columnFailures.get(libraryId);
    if (failure) return Promise.resolve(err(failure));
    if (!this.#serves(libraryId)) return Promise.resolve(this.#notFound());
    return Promise.resolve(ok(structuredClone(this.#customColumns.get(libraryId) ?? [])));
  }

  searchTerms(libraryId: string) {
    this.searchTermCalls.push(libraryId);
    const failure = this.#failure ?? this.#searchTermsFailure;
    if (failure) return Promise.resolve(err(failure));
    if (!this.#serves(libraryId)) return Promise.resolve(this.#notFound());
    const columns = this.#customColumns.get(libraryId) ?? [];
    // Calibre also lets a search name a series column's index.
    const custom = columns.flatMap(({ key, datatype }) => (datatype === "series" ? [key, `${key}_index`] : [key]));
    return Promise.resolve(ok([...STANDARD_SEARCH_TERMS, ...custom]));
  }

  search(libraryId: string, query: string, page: PageRequest): Promise<Result<SearchPage, ContentServerError>> {
    this.searches.push({ libraryId, query, ...page });
    const failure = this.#failure ?? this.#searchFailure;
    if (failure) return Promise.resolve(err(failure));
    // As the adapter: a template search is refused before anything is searched (#172).
    if (isTemplateSearch(query)) return Promise.resolve(err(templateSearchRefused(this.#url, query)));
    if (!this.#serves(libraryId)) return Promise.resolve(this.#notFound());
    const matched = this.#matched(libraryId, query);
    const sort = page.sort ?? DEFAULT_BOOK_SORT;
    const ordered = sortedIds(this.#held(libraryId), matched, sortTerms(sort));
    // Calibre answers 404 for a Field it cannot sort by, which the adapter reads as unknown_field.
    if (ordered === undefined) return Promise.resolve(err(unknownSortField(this.#url, query, sort)));
    const bookIds = ordered.slice(page.offset, page.offset + page.limit);
    return Promise.resolve(ok({ total: matched.length, bookIds }));
  }

  bookSummaries(libraryId: string, ids: readonly number[]) {
    const failure = this.#failure ?? this.#summariesFailure;
    if (failure) return Promise.resolve(err(failure));
    if (!this.#serves(libraryId)) return Promise.resolve(this.#notFound());
    const books = new Map((this.#books.get(libraryId) ?? []).map((book) => [book.id, book]));
    const summaries = ids.flatMap((id) => {
      const book = books.get(id);
      return book
        ? [
            {
              id,
              title: book.title,
              authors: [...book.authors],
              lastModified: book.lastModified,
              added: book.added,
              tags: [...book.tags],
              identifiers: { ...book.identifiers },
              formats: [...book.formats],
              ...(book.authorSort !== undefined && { authorSort: book.authorSort }),
              ...settableOf(structuredClone(book)),
            },
          ]
        : [];
    });
    return Promise.resolve(ok(summaries));
  }

  book(libraryId: string, id: number) {
    const failure = this.#failure ?? this.#bookFailure;
    if (failure) return Promise.resolve(err(failure));
    if (!this.#serves(libraryId)) return Promise.resolve(this.#notFound());
    const found = this.#books.get(libraryId)?.find((book) => book.id === id);
    return Promise.resolve(ok(found && bookOf(structuredClone(found))));
  }

  coverThumbnail(libraryId: string, id: number): Promise<Result<BookCover | undefined, ContentServerError>> {
    const failure = this.#failure ?? this.#coverFailure;
    if (failure) return Promise.resolve(err(failure));
    this.coverCalls.push(coverKey(libraryId, id));
    return Promise.resolve(ok(this.#covers.get(coverKey(libraryId, id))));
  }

  dataFiles(libraryId: string, id: number): Promise<Result<DataFile[], ContentServerError>> {
    this.dataFileCalls.push(coverKey(libraryId, id));
    const failure = this.#failure ?? this.#dataFilesFailure;
    if (failure) return Promise.resolve(err(failure));
    const held = this.#books.get(libraryId)?.some((book) => book.id === id);
    if (!this.#serves(libraryId) || !held) return Promise.resolve(this.#notFound());
    return Promise.resolve(ok(structuredClone(this.#dataFiles.get(libraryId)?.[id] ?? [])));
  }

  formatFile(libraryId: string, id: number, format: string) {
    const key = formatFileKey(libraryId, id, format);
    this.downloads.push(key);
    const failure = this.#failure ?? this.#downloadFailure;
    if (failure) return Promise.resolve(err(failure));
    const book = this.#books.get(libraryId)?.find((b) => b.id === id);
    if (!this.#serves(libraryId) || !book?.formats.includes(format.toUpperCase())) {
      return Promise.resolve(this.#notFound());
    }
    const bytes = this.#files.get(key) ?? new TextEncoder().encode(`${format.toUpperCase()} of book ${id}`);
    return Promise.resolve(ok(bytes.slice()));
  }

  ftsSearch(libraryId: string, query: string, within?: string) {
    const refused = this.#refuseWithin(within) ?? this.#refuseFullText(libraryId);
    if (refused) return Promise.resolve(refused);
    // Calibre answers 500 to a restriction it cannot parse; the fake knows unbalanced parentheses only.
    if (within !== undefined && !parenthesesClose(within)) {
      const invalid: InvalidWithin = { code: "invalid_input", reason: "unparsable_within", within };
      return Promise.resolve(err(invalid));
    }
    const matched = this.#fullText.get(libraryId)?.[query]?.bookIds ?? [];
    // Calibre applies the restriction before it ranks, so the order stays the full-text one.
    const selected = within === undefined ? undefined : new Set(this.#matched(libraryId, within));
    const bookIds = selected ? matched.filter((id) => selected.has(id)) : matched;
    const books = new Map((this.#books.get(libraryId) ?? []).map((book) => [book.id, book]));
    const summaries = bookIds.map((id) => {
      const book = books.get(id);
      return { id, title: book?.title ?? `Book ${id}`, authors: [...(book?.authors ?? [])] };
    });
    return Promise.resolve(ok({ books: summaries, indexing: { ...this.#indexing } }));
  }

  ftsSnippets(libraryId: string, bookId: number, query: string) {
    const refused = this.#refuseFullText(libraryId) ?? errOf(this.#snippetFailures.get(bookId));
    if (refused) return Promise.resolve(refused);
    return Promise.resolve(ok([...(this.#fullText.get(libraryId)?.[query]?.snippets?.[bookId] ?? [])]));
  }

  lookupMetadata(
    libraryId: string,
    bookId: number,
    query: LookupQuery,
  ): Promise<Result<MetadataLookup, ContentServerError>> {
    return Promise.resolve(this.#refuseLookup(libraryId, bookId) ?? ok(this.#lookedUp(libraryId, bookId, query)));
  }

  /**
   * What Calibre answers before its sources run (#457): no route before 9.19, 404 for a Library it
   * does not serve, 403 without write access, 404 for a Book the Library lacks.
   */
  #refuseLookup(libraryId: string, bookId: number) {
    if (this.#failure) return err(this.#failure);
    if (isKnownOlder(this.#info.calibreVersion, METADATA_LOOKUP_SINCE)) {
      return err<ContentServerError>({
        code: "calibre_too_old",
        retryable: false,
        url: this.#url,
        needed: METADATA_LOOKUP_SINCE,
      });
    }
    if (!this.#serves(libraryId)) return this.#notFound();
    if (this.#writeAccess.access === "refused") {
      const reason = this.#writeAccess.reason;
      return err<ContentServerError>({ code: "write_access_denied", retryable: false, url: this.#url, reason });
    }
    const held = this.#books.get(libraryId) ?? [];
    return held.some((book) => book.id === bookId) ? undefined : this.#notFound();
  }

  /** What the sources find for the Book and query, exactly as given; nothing for a lookup not named. */
  #lookedUp(libraryId: string, bookId: number, query: LookupQuery): MetadataLookup {
    const named = (this.#lookups.get(libraryId) ?? []).find(
      (lookup) => lookup.bookId === bookId && isDeepStrictEqual(lookup.query, query),
    );
    return named ? structuredClone(named.found) : { candidates: [], ignoredFields: [] };
  }

  writeAccess(libraryId: string): Promise<WriteAccess> {
    this.writeAccessProbes.push(libraryId);
    return Promise.resolve(this.#failure ? probeFailed(this.#failure) : { ...this.#writeAccess });
  }

  annotations(libraryId: string, search: AnnotationSearch): Promise<Result<StoredAnnotation[], ContentServerError>> {
    this.annotationCalls.push({ libraryId, ...search });
    const refused = this.#refuseAnnotations(libraryId, search);
    if (refused) return Promise.resolve(refused);
    const stored = (this.#annotations.get(libraryId) ?? []).filter(
      (a) => (search.bookId === undefined || a.bookId === search.bookId) && (!search.type || typeOf(a) === search.type),
    );
    if (search.query === undefined) return Promise.resolve(ok(structuredClone(stored)));
    const byId = new Map(stored.map((a) => [a.id, a]));
    const found = new Map(Object.entries(this.#annotationSearches.get(libraryId) ?? {})).get(search.query) ?? [];
    return Promise.resolve(ok(structuredClone(found.flatMap((id) => byId.get(id) ?? []))));
  }

  /** What Calibre answers before it runs `annotations`: a failure, 404, 403 without write access, a bad query. */
  #refuseAnnotations(libraryId: string, { query }: AnnotationSearch, ownFailure = this.#annotationsFailure) {
    const failure = this.#failure ?? ownFailure;
    if (failure) return err(failure);
    if (!this.#serves(libraryId)) return this.#notFound();
    // The command is not `readonly`: Calibre refuses it as it refuses a write (#177).
    if (this.#writeAccess.access === "refused") {
      const reason = this.#writeAccess.reason;
      return err<ContentServerError>({ code: "write_access_denied", retryable: false, url: this.#url, reason });
    }
    if (query !== undefined && (query.match(/"/g) ?? []).length % 2 === 1) {
      const reason = `Failed to parse search query: ${query} with error: unterminated string`;
      return err<ContentServerError>({ code: "invalid_query", retryable: false, url: this.#url, query, reason });
    }
    return undefined;
  }

  notes(libraryId: string, query: string): Promise<Result<Note[], ContentServerError>> {
    this.noteCalls.push({ libraryId, query });
    // The `notes` command is not `readonly`, so it is refused as `annotations` is (#177).
    const refused = this.#refuseAnnotations(libraryId, { query }, this.#notesFailure);
    if (refused) return Promise.resolve(refused);
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const found = (this.#notes.get(libraryId) ?? []).filter((n) => {
      const searchable = `${n.item}\n${n.text}`.toLowerCase();
      return n.text !== "" && words.every((word) => searchable.includes(word));
    });
    return Promise.resolve(
      ok(found.map(({ category, item, text, excerpt }) => ({ category, item, text: excerpt ?? text, excerpt: true }))),
    );
  }

  note(libraryId: string, ref: NoteRef): Promise<Result<ItemNote, ContentServerError>> {
    this.noteCalls.push({ libraryId, ...ref });
    const failure = this.#failure ?? this.#noteFailure;
    if (failure) return Promise.resolve(err(failure));
    if (!this.#serves(libraryId)) return Promise.resolve(this.#notFound());
    if (!NOTE_CATEGORIES.has(ref.category) && !ref.category.startsWith("#")) {
      return Promise.resolve(ok({ found: "no_notes_in_category" }));
    }
    // Calibre matches the item in any case.
    const held = (this.#notes.get(libraryId) ?? []).find(
      (n) => n.category === ref.category && n.item.toLowerCase() === ref.item.toLowerCase(),
    );
    if (!held) return Promise.resolve(ok({ found: "no_item" }));
    return Promise.resolve(
      ok(
        held.text === "" ? { found: "no_note" } : { found: "note", note: { ...ref, text: held.text, excerpt: false } },
      ),
    );
  }

  categories(libraryId: string): Promise<Result<Category[], ContentServerError>> {
    const failure = this.#failure ?? this.#categoriesFailure;
    if (failure) return Promise.resolve(err(failure));
    if (!this.#serves(libraryId)) return Promise.resolve(this.#notFound());
    const listed = (this.#categories.get(libraryId) ?? []).filter((category) => category.listed !== false);
    return Promise.resolve(ok(listed.map(({ key, name }) => ({ key, name }))));
  }

  categoryItems(
    libraryId: string,
    category: string,
    page: CategoryPageRequest,
  ): Promise<Result<CategoryItemsPage, ContentServerError>> {
    this.categoryCalls.push({ libraryId, category, ...page });
    const failure = this.#failure ?? this.#categoryItemsFailures.get(category);
    if (failure) return Promise.resolve(err(failure));
    const held = this.#serves(libraryId)
      ? this.#categories.get(libraryId)?.find(({ key }) => key === category)
      : undefined;
    // Calibre answers 404 for a Category, or a Library, it does not have.
    if (!held) return Promise.resolve(this.#notFound());
    const sorted = sortedItems(held.items, page.sort);
    const items = sorted.slice(page.offset, page.offset + page.limit).map(({ name, count }) => ({ name, count }));
    return Promise.resolve(ok({ total: held.items.length, items, topLevelOnly: held.topLevelOnly ?? false }));
  }

  setFields({ libraryId, bookId, changes }: SetFieldsCall) {
    this.writes.push({ method: "setFields", libraryId, bookId, changes: structuredClone(changes) });
    const planned = this.#nextFailures.get("setFields");
    this.#nextFailures.delete("setFields");
    if (this.#failure) return Promise.resolve(err(this.#failure));
    if (planned && !planned.afterApplying) return Promise.resolve(err(planned.error));
    const books = this.#books.get(libraryId);
    const book = books?.find(({ id }) => id === bookId);
    if (!this.#serves(libraryId) || !books || !book) return Promise.resolve(this.#notFound());
    const applied = applyChanges(book, changes);
    // Calibre answers 500 to a Field name it does not have: a KeyError inside set-fields.
    if (!applied) {
      return Promise.resolve(
        err<ContentServerError>({ code: "write_unconfirmed", retryable: false, url: this.#url, status: 500 }),
      );
    }
    const written = books.map((other) => (other === book ? applied : other));
    this.#store(libraryId, respellItems(written, applied, Object.keys(changes)));
    if (planned) return Promise.resolve(err(planned.error));
    return Promise.resolve(ok(storedFieldsOf(structuredClone(applied))));
  }

  addBook(libraryId: string, file: UploadFile, allowDuplicate: boolean) {
    this.uploads.push({ libraryId, name: file.name, allowDuplicate });
    const planned = this.#nextFailures.get("addBook");
    this.#nextFailures.delete("addBook");
    if (this.#failure) return Promise.resolve(err(this.#failure));
    if (planned && !planned.afterApplying) return Promise.resolve(err(planned.error));
    const books = this.#books.get(libraryId) ?? [];
    if (!this.#serves(libraryId)) return Promise.resolve(this.#notFound());
    const named = this.#uploadMetadata.get(file.name) ?? { title: stem(file.name), authors: ["Unknown"] };
    const read = { title: named.title, authors: [...named.authors] };
    // Calibre's own check with duplicates off: the same title and authors, ignoring case.
    const duplicates = allowDuplicate ? [] : books.filter((book) => sameNamedBook(book, read));
    const answer: UploadAnswer =
      duplicates.length > 0
        ? { ...read, added: false, duplicates: duplicates.map((b) => ({ title: b.title, authors: [...b.authors] })) }
        : {
            ...read,
            added: true,
            bookId: this.#addBook(libraryId, books, { ...read, name: file.name, identifiers: named.identifiers ?? {} }),
          };
    if (planned) return Promise.resolve(err(planned.error));
    return Promise.resolve(ok(answer));
  }

  deleteBooks(libraryId: string, ids: readonly number[]): Promise<Result<void, ContentServerError>> {
    this.deletions.push({ libraryId, bookIds: [...ids] });
    const planned = this.#nextFailures.get("deleteBooks");
    this.#nextFailures.delete("deleteBooks");
    if (this.#failure) return Promise.resolve(err(this.#failure));
    if (planned && !planned.afterApplying) return Promise.resolve(err(planned.error));
    if (!this.#serves(libraryId)) return Promise.resolve(this.#notFound());
    // Calibre moves the Books it has to its trash and says nothing of the ids it lacks (#31 live probe).
    const gone = new Set(ids);
    this.#books.set(
      libraryId,
      (this.#books.get(libraryId) ?? []).filter((book) => !gone.has(book.id)),
    );
    return Promise.resolve(planned ? err(planned.error) : ok(undefined));
  }

  changeCategoryItem(libraryId: string, change: CategoryItemChange): Promise<Result<number, ContentServerError>> {
    this.itemChanges.push({ libraryId, ...change });
    const planned = this.#nextFailures.get("changeCategoryItem");
    this.#nextFailures.delete("changeCategoryItem");
    if (this.#failure) return Promise.resolve(err(this.#failure));
    if (planned && !planned.afterApplying) return Promise.resolve(err(planned.error));
    if (!this.#serves(libraryId)) return Promise.resolve(this.#notFound());
    const limit = change.query === undefined ? undefined : this.#matched(libraryId, change.query);
    const applied = changeItem(this.#books.get(libraryId) ?? [], change, limit);
    if (!applied) {
      // Calibre's `[false, message]`, in the Content Server's language.
      const reason = `No item named ${change.item} found in the field ${change.field}`;
      return Promise.resolve(err({ code: "server_error", retryable: false, url: this.#url, status: 200, reason }));
    }
    this.#store(libraryId, applied.books);
    const count = this.#nextItemCount ?? applied.changed;
    this.#nextItemCount = undefined;
    return Promise.resolve(planned ? err(planned.error) : ok(count));
  }

  /** Store the Books a write left, each one it changed last modified now (#290). */
  #store(libraryId: string, books: readonly Book[]): void {
    this.#books.set(libraryId, stampChanged(this.#books.get(libraryId) ?? [], books, this.#now()));
  }

  /** A Library's Books and the datatypes of its custom columns, from its options and its Books' Fields. */
  #held(libraryId: string): HeldLibrary {
    const books = this.#books.get(libraryId) ?? [];
    const columns = new Map(books.flatMap((book) => book.customFields.map((f) => [f.key, f.datatype] as const)));
    for (const column of this.#customColumns.get(libraryId) ?? []) columns.set(column.key, column.datatype);
    return { books, customColumns: columns };
  }

  /** The ids of every Book an expression finds: named in the options, all, or a Category item's. */
  #matched(libraryId: string, query: string): number[] {
    const books = this.#books.get(libraryId) ?? [];
    if (query === "") return books.map((book) => book.id);
    // A Map, so an expression such as `valueOf` finds no Object.prototype member.
    const named = new Map(Object.entries(this.#matches.get(libraryId) ?? {}));
    return named.get(query) ?? itemSearch(books, query, (limit) => this.#matched(libraryId, limit));
  }

  /** Store a new Book with the next id, as Calibre's add does; its one Format is the file's. */
  #addBook(libraryId: string, books: Book[], file: Required<UploadedMetadata> & { name: string }): number {
    const id = Math.max(0, ...this.#allBookIds()) + 1;
    const format = file.name.includes(".") ? (file.name.split(".").pop() ?? "").toUpperCase() : "";
    const { title, authors, identifiers } = file;
    books.push(aBook({ id, title, authors, identifiers, formats: format ? [format] : [] }));
    this.#books.set(libraryId, books);
    return id;
  }

  #allBookIds(): number[] {
    return [...this.#books.values()].flatMap((books) => books.map((book) => book.id));
  }

  /** As the adapter: a template in `within` is refused before anything is sent (#172). */
  #refuseWithin(within: string | undefined) {
    if (within === undefined || !isTemplateSearch(within)) return undefined;
    return err(templateSearchRefused(this.#url, within));
  }

  /** What Calibre answers before any full-text work: a failure, 404, or 428 when it is off. */
  #refuseFullText(libraryId: string) {
    const failure = this.#failure ?? this.#fullTextFailure;
    if (failure) return err(failure);
    if (!this.#serves(libraryId)) return this.#notFound();
    if (!this.#fts.has(libraryId)) {
      return err<ContentServerError>({ code: "fts_disabled", retryable: false, url: this.#url, libraryId });
    }
    return undefined;
  }

  #serves(libraryId: string): boolean {
    return this.#info.libraries.some((l) => l.id === libraryId);
  }

  /** What the Content Server answers for a Library it does not serve: HTTP 404. */
  #notFound() {
    return err<ContentServerError>({ code: "bad_response", retryable: false, url: this.#url, status: 404 });
  }
}

/** Whether every parenthesis of a Search expression closes, as Calibre's parser needs. */
function parenthesesClose(expression: string): boolean {
  let open = 0;
  for (const { text } of expressionTokens(expression)) {
    if (text === "(") open += 1;
    if (text === ")") open -= 1;
    if (open < 0) return false;
  }
  return open === 0;
}

/** A held Book as `/ajax/book` is read: without the author sort. */
const bookOf = ({ authorSort: _authorSort, ...book }: FakeBook): Book => book;

/** The Fields a bulk update sets, as `/ajax/books` gives them with a Book's summary (#246). */
const settableOf = ({ series, publisher, published, rating, languages, customFields }: Book): SettableFields => ({
  ...(series && { series }),
  ...(publisher !== undefined && { publisher }),
  ...(published !== undefined && { published }),
  rating,
  languages,
  customFields,
});

/** A Category item the fake's Note calls find: its whole Note, "" without one, and its search excerpt. */
export interface FakeNote extends NoteRef {
  text: string;
  excerpt?: string;
}

/** One Category as the fake holds it: its items A to Z, each with its Book count and average rating. */
export interface FakeCategory extends Category {
  items: { name: string; count: number; rating?: number }[];
  /** False for a Category Calibre answers but does not list (`formats`). */
  listed?: boolean;
  /** Calibre shows it as a hierarchy and lists only its top-level items. */
  topLevelOnly?: boolean;
}

/**
 * The items in Calibre's order for `sort`. Calibre sorts stably, from its own order of most Books first
 * then A to Z (the #177 recordings), so ties of count keep A to Z and ties of rating keep most Books first.
 */
function sortedItems(items: FakeCategory["items"], sort: CategoryPageRequest["sort"]): FakeCategory["items"] {
  if (sort === "name") return items;
  const byCount = items.toSorted((a, b) => b.count - a.count);
  return sort === "count" ? byCount : byCount.toSorted((a, b) => (b.rating ?? 0) - (a.rating ?? 0));
}

/** The Categories that take Notes in Calibre 9.20, besides a custom column (`#shelf`). */
const NOTE_CATEGORIES = new Set(["authors", "languages", "publisher", "series", "tags"]);

/** An option's record as a Map, so a key such as `valueOf` finds no Object.prototype member. */
const mapOf = <V>(record: Record<string, V> | undefined): Map<string, V> => new Map(Object.entries(record ?? {}));

/** A removed Annotation keeps its type in Calibre, but nothing reads it: it matches no type filter. */
const typeOf = (annotation: StoredAnnotation): string | undefined =>
  "removed" in annotation ? undefined : annotation.type;

const errOf = (error: ContentServerError | undefined) => (error ? err(error) : undefined);

/** A file name without its extension, as Calibre titles a file without metadata. */
const stem = (name: string): string => (name.includes(".") ? name.slice(0, name.lastIndexOf(".")) : name);

const lowerNames = (names: readonly string[]): string => names.map((n) => n.toLowerCase()).join("&");

function sameNamedBook(book: NamedBook, other: NamedBook): boolean {
  return (
    book.title.toLowerCase() === other.title.toLowerCase() && lowerNames(book.authors) === lowerNames(other.authors)
  );
}
