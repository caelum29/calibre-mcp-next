// An Annotation (GLOSSARY): a highlight or bookmark a reader made inside a Book, as Calibre's
// `annotations` command stores it (#180). One shape for a search hit and for a Book's full list.
// Calibre keeps a removed one as a skeleton for merging; it is never shown. Pure.

/** The two kinds Calibre's viewers make, in the order a tool lists them. */
export const ANNOTATION_TYPES = ["highlight", "bookmark"] as const;

/** One of {@link ANNOTATION_TYPES}. */
export type AnnotationType = (typeof ANNOTATION_TYPES)[number];

/** Who made it: the desktop viewer (Calibre's `local:viewer`), or a named user of the web reader. */
export type AnnotationReader = { reader: "desktop" } | { reader: "web"; user: string };

/** One highlight or bookmark the human made, as a tool shows it. */
export interface Annotation {
  id: number;
  bookId: number;
  bookTitle: string;
  /** The Format it was made in, upper case: an Annotation belongs to one Format. */
  format: string;
  type: AnnotationType;
  /** A highlight's highlighted text (may be empty), a bookmark's title. */
  text: string;
  /** The human's note on a highlight; null without one. */
  note: string | null;
  /** The chapter path from the Book's TOC, outermost first; empty when Calibre gives none. */
  chapter: string[];
  /** When it was made, as Calibre stores it (ISO 8601). */
  timestamp: string;
  madeBy: AnnotationReader;
}

/** What Calibre keeps of a removed Annotation: never shown. */
export interface RemovedAnnotation {
  id: number;
  bookId: number;
  removed: true;
}

/** An Annotation as Calibre stores it: live or removed. */
export type StoredAnnotation = Annotation | RemovedAnnotation;

/** What one `annotations` call asks Calibre for: a text search, one Book's list, or both, of one type or both. */
export interface AnnotationSearch {
  /** Calibre's full-text query over highlighted text, notes and bookmark titles; absent lists them all. */
  query?: string | undefined;
  bookId?: number | undefined;
  /** Absent means both types. */
  type?: AnnotationType | undefined;
}

/** The Annotations a reader can see: removed ones dropped here, whatever Calibre sent (#180). */
export function visibleAnnotations(stored: readonly StoredAnnotation[]): Annotation[] {
  return stored.filter((a): a is Annotation => !("removed" in a));
}
