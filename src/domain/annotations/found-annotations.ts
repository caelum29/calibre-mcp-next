// One page of Annotations, as `calibre_search_annotations` reports it (#180): a text search across a
// Library, one Book's full list, or both. Pure: the use-case in app/search-annotations.ts gathers the
// facts; the tool maps them to its structuredContent.
import type { Annotation, AnnotationType } from "./annotation.js";

/** One page of the Annotations a search found, with what it searched and how to go on. */
export interface FoundAnnotations {
  libraryId: string;
  /** The text searched for; null for a Book's full list. */
  query: string | null;
  /** The Book searched in; null across the Library. */
  bookId: number | null;
  /** The one type asked for; null for both. */
  type: AnnotationType | null;
  /** How many Annotations match in all, removed ones not counted. */
  total: number;
  /** Position of this page's first Annotation among all matches, from 0. */
  offset: number;
  annotations: Annotation[];
  /** Continues the same search at the next page; null on the last page. */
  nextCursor: string | null;
}

/** A call with neither a query nor a Book: it would list every Annotation of the Library unasked. */
export interface NoAnnotationScope {
  code: "invalid_input";
  reason: "no_scope";
}
