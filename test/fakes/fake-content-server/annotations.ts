// The Annotations part of FakeContentServer: the highlights, bookmarks and notes of the Books (ADR-0046).
import type { AnnotationSearch, StoredAnnotation } from "../../../src/domain/annotations/annotation.js";
import type { ContentServerError } from "../../../src/domain/content-server/content-server-error.js";
import { ok, type Result } from "../../../src/domain/kernel/result.js";
import { FullTextPart, type FullTextOptions } from "./full-text.js";
import { mapOf } from "./state.js";

/** The options of the Annotations part. */
export interface AnnotationsOptions extends FullTextOptions {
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
}

/** A removed Annotation keeps its type in Calibre, but nothing reads it: it matches no type filter. */
const typeOf = (annotation: StoredAnnotation): string | undefined =>
  "removed" in annotation ? undefined : annotation.type;

/** `annotations`. */
export class AnnotationsPart extends FullTextPart {
  readonly #annotations: Map<string, StoredAnnotation[]>;
  readonly #annotationSearches: Map<string, Record<string, number[]>>;
  #annotationsFailure: ContentServerError | undefined;
  /** Every `annotations` call, in order. */
  readonly annotationCalls: ({ libraryId: string } & AnnotationSearch)[] = [];

  constructor(options: AnnotationsOptions = {}) {
    super(options);
    this.#annotations = mapOf(options.annotations);
    this.#annotationSearches = mapOf(options.annotationSearches);
  }

  /** Make only `annotations` fail, as an older Calibre without the command does. */
  failAnnotationsWith(error: ContentServerError): void {
    this.#annotationsFailure = error;
  }

  override recover(): void {
    super.recover();
    this.#annotationsFailure = undefined;
  }

  annotations(libraryId: string, search: AnnotationSearch): Promise<Result<StoredAnnotation[], ContentServerError>> {
    this.annotationCalls.push({ libraryId, ...search });
    const refused = this.refuseCommand(libraryId, search.query, this.#annotationsFailure);
    if (refused) return Promise.resolve(refused);
    const stored = (this.#annotations.get(libraryId) ?? []).filter(
      (a) => (search.bookId === undefined || a.bookId === search.bookId) && (!search.type || typeOf(a) === search.type),
    );
    if (search.query === undefined) return Promise.resolve(ok(structuredClone(stored)));
    const byId = new Map(stored.map((a) => [a.id, a]));
    const found = new Map(Object.entries(this.#annotationSearches.get(libraryId) ?? {})).get(search.query) ?? [];
    return Promise.resolve(ok(structuredClone(found.flatMap((id) => byId.get(id) ?? []))));
  }
}
