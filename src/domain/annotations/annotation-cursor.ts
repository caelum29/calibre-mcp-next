// The Cursor of calibre_search_annotations (GLOSSARY: Cursor, #180): an opaque token for the next
// page of one Annotation search, bound to its Library, query, Book and type, so it pages that search
// and nothing else. Not signed: a forged offset only pages the same search, which the caller could ask
// for anyway. Pure: base64url over JSON.
import { fromBase64Url, toBase64Url } from "../kernel/base64url.js";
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

/** Bump when the token's shape changes: older tokens are then refused, never misread. */
const VERSION = 1;
/** Tells this token from another tool's, which share base64url over JSON. */
const KIND = "annotations";

/** The token for `position`. */
export function encodeAnnotationCursor(position: AnnotationPosition): string {
  const { libraryId: l, query: q, bookId: b, type: t, offset: o } = position;
  return toBase64Url(JSON.stringify({ v: VERSION, k: KIND, l, q, b, t, o }));
}

/** The position a token names, or undefined for anything this server did not issue. */
export function decodeAnnotationCursor(token: string): AnnotationPosition | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(fromBase64Url(token));
  } catch {
    return undefined;
  }
  return positionOf(parsed);
}

const isRecord = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isCount = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0;

const isType = (value: unknown): value is AnnotationType => ANNOTATION_TYPES.some((type) => type === value);

function positionOf(value: unknown): AnnotationPosition | undefined {
  if (!isRecord(value) || value["v"] !== VERSION || value["k"] !== KIND) return undefined;
  const { l, q, b, t, o } = value;
  if (typeof l !== "string" || !isCount(o)) return undefined;
  if (!(q === null || typeof q === "string") || !(b === null || isCount(b)) || !(t === null || isType(t))) {
    return undefined;
  }
  return { libraryId: l, query: q, bookId: b, type: t, offset: o };
}
