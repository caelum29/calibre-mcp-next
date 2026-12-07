// The Cursor of calibre_search_annotations (GLOSSARY: Cursor, #180): an opaque token for the next
// page of one Annotation search, bound to its Library, query, Book and type, so it pages that search
// and nothing else. Unsigned by choice: a forged offset only pages the same search, which the caller
// could ask for anyway. The token format is the kernel's (#389).
import { decodeCursor, encodeCursor, isCount, type InvalidCursor } from "../kernel/cursor.js";
import type { JsonObject } from "../kernel/json.js";
import { ANNOTATION_TYPES, type AnnotationType } from "./annotation.js";

/** Where the next page of one Annotation search starts, and which search it belongs to. */
export interface AnnotationPosition {
  libraryId: string;
  query: string | null;
  bookId: number | null;
  type: AnnotationType | null;
  offset: number;
}

const KIND = "calibre_search_annotations";

/** The token for `position`. */
export function encodeAnnotationCursor(position: AnnotationPosition): string {
  const { libraryId: l, query: q, bookId: b, type: t, offset: o } = position;
  return encodeCursor(KIND, { l, q, b, t, o });
}

/** The position a token names, or why it was refused. */
export function decodeAnnotationCursor(token: string): AnnotationPosition | InvalidCursor {
  const fields = decodeCursor(token, KIND);
  if (!fields.ok) return fields.error;
  return positionOf(fields.value) ?? { code: "invalid_cursor", reason: "unreadable" };
}

const isType = (value: unknown): value is AnnotationType => ANNOTATION_TYPES.some((type) => type === value);

function positionOf({ l, q, b, t, o }: JsonObject): AnnotationPosition | undefined {
  if (typeof l !== "string" || !isCount(o)) return undefined;
  if (!(q === null || typeof q === "string") || !(b === null || isCount(b)) || !(t === null || isType(t))) {
    return undefined;
  }
  return { libraryId: l, query: q, bookId: b, type: t, offset: o };
}
