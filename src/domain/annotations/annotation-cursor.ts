// The Cursor of calibre_search_annotations (GLOSSARY: Cursor, #180): an opaque token for the next
// page of one Annotation search, bound to its Library, query, Book and type, so it pages that search
// and nothing else. Unsigned by choice: a forged offset only pages the same search, which the caller
// could ask for anyway. The token format is the kernel's (#389); whether a call continues the search,
// and the next page's token, are decided here (#390).
import {
  continuePosition,
  decodePosition,
  differs,
  encodeCursor,
  givenText,
  isCount,
  nextOffset,
  type InvalidCursor,
} from "../kernel/cursor.js";
import type { JsonObject } from "../kernel/json.js";
import type { Result } from "../kernel/result.js";
import { ANNOTATION_TYPES, type AnnotationType } from "./annotation.js";

/** Where the next page of one Annotation search starts, and which search it belongs to. */
export interface AnnotationPosition {
  libraryId: string;
  query: string | null;
  bookId: number | null;
  type: AnnotationType | null;
  offset: number;
}

/** The token for `position`. */
export function encodeAnnotationCursor(position: AnnotationPosition): string {
  const { libraryId: l, query: q, bookId: b, type: t, offset: o } = position;
  return encodeCursor("calibre_search_annotations", { l, q, b, t, o });
}

/** The position a token names, or why it was refused. */
export function decodeAnnotationCursor(token: string): AnnotationPosition | InvalidCursor {
  return decodePosition(token, "calibre_search_annotations", positionOf);
}

/** What a call repeats of the search its Cursor continues; omitted or blank = the Cursor's. */
export interface AnnotationRepeated {
  query?: string | undefined;
  bookId?: number | undefined;
  type?: AnnotationType | undefined;
}

/** The position a token names, unless it was refused or the call repeats another query, Book or type. */
export function continueAnnotationCursor(
  token: string,
  repeated: AnnotationRepeated,
): Result<AnnotationPosition, InvalidCursor<"other_search">> {
  const repeatsOther = (position: AnnotationPosition) =>
    differs(givenText(repeated.query), position.query) ||
    differs(repeated.bookId, position.bookId) ||
    differs(repeated.type, position.type);
  return continuePosition(decodeAnnotationCursor(token), repeatsOther, "other_search");
}

/** The token for the page after `shown` Annotations from `position`, or null after the last page. */
export function nextAnnotationCursor(position: AnnotationPosition, shown: number, total: number): string | null {
  const offset = nextOffset(position.offset, shown, total);
  return offset === null ? null : encodeAnnotationCursor({ ...position, offset });
}

const isType = (value: unknown): value is AnnotationType => ANNOTATION_TYPES.some((type) => type === value);

function positionOf({ l, q, b, t, o }: JsonObject): AnnotationPosition | undefined {
  if (typeof l !== "string" || !isCount(o)) return undefined;
  if (!(q === null || typeof q === "string") || !(b === null || isCount(b)) || !(t === null || isType(t))) {
    return undefined;
  }
  return { libraryId: l, query: q, bookId: b, type: t, offset: o };
}
