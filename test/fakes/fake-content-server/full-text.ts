// The Full text part of FakeContentServer: Calibre's full-text search and its snippets (ADR-0046).
import { isTemplateSearch, expressionTokens } from "../../../src/domain/book/search-expression.js";
import {
  templateSearchRefused,
  type ContentServerError,
} from "../../../src/domain/content-server/content-server-error.js";
import type { FtsIndexing, InvalidWithin } from "../../../src/domain/full-text/full-text-matches.js";
import { err, ok } from "../../../src/domain/kernel/result.js";
import { BookFilesPart, type BookFilesOptions } from "./book-files.js";

/** The options of the Full text part. */
export interface FullTextOptions extends BookFilesOptions {
  /**
   * Calibre full-text search per Library ID then query: the matching book ids, best first, and
   * each Book's snippets with Calibre's highlight markers. A query not named here matches nothing.
   */
  fullText?: Record<string, Record<string, { bookIds: number[]; snippets?: Record<number, string[]> }>>;
  /** Calibre's full-text indexing progress; default nothing left of nothing. */
  ftsIndexing?: FtsIndexing;
  /** Calibre's reason for a `within` whose parentheses do not close, as 9.22 gives one (#1020); none when absent. */
  parseReason?: string;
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

const errOf = (error: ContentServerError | undefined) => (error ? err(error) : undefined);

/** `ftsSearch` and `ftsSnippets`. */
export class FullTextPart extends BookFilesPart {
  readonly #fullText: Map<string, Record<string, { bookIds: number[]; snippets?: Record<number, string[]> }>>;
  readonly #indexing: FtsIndexing;
  readonly #parseReason: string | undefined;
  #fullTextFailure: ContentServerError | undefined;
  readonly #snippetFailures = new Map<number, ContentServerError>();

  constructor(options: FullTextOptions = {}) {
    super(options);
    this.#fullText = new Map(Object.entries(options.fullText ?? {}));
    this.#indexing = options.ftsIndexing ?? { left: 0, total: 0 };
    this.#parseReason = options.parseReason;
  }

  /** Make `ftsSearch` and `ftsSnippets` fail, as Calibre does for a query it cannot parse. */
  failFullTextWith(error: ContentServerError): void {
    this.#fullTextFailure = error;
  }

  /** Make only `ftsSnippets` of one Book fail, as when Calibre stalls on a large Book. */
  failSnippetsWith(bookId: number, error: ContentServerError): void {
    this.#snippetFailures.set(bookId, error);
  }

  override recover(): void {
    super.recover();
    this.#fullTextFailure = undefined;
    this.#snippetFailures.clear();
  }

  ftsSearch(libraryId: string, query: string, within?: string) {
    const refused = this.#refuseWithin(within) ?? this.#refuseFullText(libraryId);
    if (refused) return Promise.resolve(refused);
    const invalid = within === undefined ? undefined : this.#unparsableWithin(libraryId, within);
    if (invalid) return Promise.resolve(err(invalid));
    const matched = this.#fullText.get(libraryId)?.[query]?.bookIds ?? [];
    // Calibre applies the restriction before it ranks, so the order stays the full-text one.
    const selected = within === undefined ? undefined : new Set(this.matched(libraryId, within));
    const bookIds = selected ? matched.filter((id) => selected.has(id)) : matched;
    const books = new Map((this.books.get(libraryId) ?? []).map((book) => [book.id, book]));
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

  /** As the adapter: a template in `within` is refused before anything is sent (#172). */
  #refuseWithin(within: string | undefined) {
    if (within === undefined || !isTemplateSearch(within)) return undefined;
    return err(templateSearchRefused(this.url, within));
  }

  /** A restriction Calibre cannot parse; the fake knows unbalanced parentheses and unknown names only. */
  #unparsableWithin(libraryId: string, within: string): InvalidWithin | undefined {
    const invalid: InvalidWithin = { code: "invalid_input", reason: "unparsable_within", within };
    if (!parenthesesClose(within)) {
      return { ...invalid, ...(this.#parseReason !== undefined && { calibreReason: this.#parseReason }) };
    }
    const refusedName = this.refusedName(libraryId, within);
    if (!refusedName) return undefined;
    return { ...invalid, ...(refusedName.unknownName && { unknownName: refusedName.unknownName }) };
  }

  /** What Calibre answers before any full-text work: a failure, 404, or 428 when it is off. */
  #refuseFullText(libraryId: string) {
    const failure = this.failure ?? this.#fullTextFailure;
    if (failure) return err(failure);
    if (!this.serves(libraryId)) return this.notFound();
    if (!this.ftsLibraryIds.has(libraryId)) {
      return err<ContentServerError>({ code: "fts_disabled", retryable: false, url: this.url, libraryId });
    }
    return undefined;
  }
}
