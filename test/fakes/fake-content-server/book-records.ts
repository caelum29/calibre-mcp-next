// The Book records part of FakeContentServer: search, the summaries a bulk update reads, one Book (ADR-0046).
import type { PageRequest, SearchPage } from "../../../src/domain/book/search.js";
import { DEFAULT_BOOK_SORT } from "../../../src/domain/book/search.js";
import type { Book, BookSummaryRecord, SettableFields } from "../../../src/domain/book/book.js";
import { sortTerms } from "../../../src/domain/book/sort.js";
import { isTemplateSearch } from "../../../src/domain/book/search-expression.js";
import {
  templateSearchRefused,
  unknownSortField,
  unparsedSearch,
  type ContentServerError,
} from "../../../src/domain/content-server/content-server-error.js";
import { err, ok, type Result } from "../../../src/domain/kernel/result.js";
import { sortedIds, type HeldLibrary } from "../sort-books.js";
import { LibraryPart } from "./library.js";
import type { FakeBook } from "./state.js";

/** One `search` call as the fake received it, for tests that check what reached the port. */
export interface SearchCall extends PageRequest {
  libraryId: string;
  query: string;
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

/** `search`, `bookSummaries` and `book`. */
export class BookRecordsPart extends LibraryPart {
  /** Every `search` call, in order. */
  readonly searches: SearchCall[] = [];
  #searchFailure: ContentServerError | undefined;
  #summariesFailure: ContentServerError | undefined;
  #bookFailure: ContentServerError | undefined;

  /** Make only `search` fail, as Calibre does for an expression it cannot parse. */
  failSearchWith(error: ContentServerError): void {
    this.#searchFailure = error;
  }

  /** Make only `bookSummaries` fail, while library info still answers. */
  failSummariesWith(error: ContentServerError): void {
    this.#summariesFailure = error;
  }

  /** Make only `book` fail, as a Book lookup that times out after library info answered. */
  failBookWith(error: ContentServerError): void {
    this.#bookFailure = error;
  }

  override recover(): void {
    super.recover();
    this.#searchFailure = undefined;
    this.#summariesFailure = undefined;
    this.#bookFailure = undefined;
  }

  search(libraryId: string, query: string, page: PageRequest): Promise<Result<SearchPage, ContentServerError>> {
    this.searches.push({ libraryId, query, ...page });
    const failure = this.failure ?? this.#searchFailure;
    if (failure) return Promise.resolve(err(failure));
    // As the adapter: a template search is refused before anything is searched (#172).
    if (isTemplateSearch(query)) return Promise.resolve(err(templateSearchRefused(this.url, query)));
    if (!this.serves(libraryId)) return Promise.resolve(this.notFound());
    // Calibre answers a bare 500 to an unknown Saved search or Virtual library name (#498)
    const refused = this.refusedName(libraryId, query);
    if (refused) return Promise.resolve(err(unparsedSearch(this.url, query, { status: 500, ...refused })));
    const matched = this.matched(libraryId, query);
    const sort = page.sort ?? DEFAULT_BOOK_SORT;
    const ordered = sortedIds(this.#held(libraryId), matched, sortTerms(sort));
    // Calibre answers 404 for a Field it cannot sort by, which the adapter reads as unknown_field.
    if (ordered === undefined) return Promise.resolve(err(unknownSortField(this.url, query, sort)));
    const bookIds = ordered.slice(page.offset, page.offset + page.limit);
    return Promise.resolve(ok({ total: matched.length, bookIds }));
  }

  bookSummaries(libraryId: string, ids: readonly number[]): Promise<Result<BookSummaryRecord[], ContentServerError>> {
    const failure = this.failure ?? this.#summariesFailure;
    if (failure) return Promise.resolve(err(failure));
    if (!this.serves(libraryId)) return Promise.resolve(this.notFound());
    const books = new Map((this.books.get(libraryId) ?? []).map((book) => [book.id, book]));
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
              ...(book.comments !== undefined && { comments: book.comments }),
              ...settableOf(structuredClone(book)),
            },
          ]
        : [];
    });
    return Promise.resolve(ok(summaries));
  }

  book(libraryId: string, id: number) {
    const failure = this.failure ?? this.#bookFailure;
    if (failure) return Promise.resolve(err(failure));
    if (!this.serves(libraryId)) return Promise.resolve(this.notFound());
    const found = this.books.get(libraryId)?.find((book) => book.id === id);
    return Promise.resolve(ok(found && bookOf(structuredClone(found))));
  }

  /** A Library's Books and the datatypes of its custom columns, from its options and its Books' Fields. */
  #held(libraryId: string): HeldLibrary {
    const books = this.books.get(libraryId) ?? [];
    const columns = new Map(books.flatMap((book) => book.customFields.map((f) => [f.key, f.datatype] as const)));
    for (const column of this.columns.get(libraryId) ?? []) columns.set(column.key, column.datatype);
    return { books, customColumns: columns };
  }
}
