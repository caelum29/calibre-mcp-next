// The Cursor of calibre_search_notes (GLOSSARY: Cursor, #181): an opaque token for the next page of one
// Note search, bound to its Library and query, so it pages that search and nothing else. Not signed: a
// forged offset only pages the same search, which the caller could ask for anyway. Pure: base64url over JSON.
import { fromBase64Url, toBase64Url } from "../kernel/base64url.js";
import type { JsonObject } from "../kernel/json.js";

/** Where the next page of one Note search starts, and which search it belongs to. */
export interface NotePosition {
  libraryId: string;
  query: string;
  offset: number;
}

/** Bump when the token's shape changes: older tokens are then refused, never misread. */
const VERSION = 1;
/** Tells this token from another tool's, which share base64url over JSON. */
const KIND = "notes";

/** The token for `position`. */
export function encodeNoteCursor(position: NotePosition): string {
  const { libraryId: l, query: q, offset: o } = position;
  return toBase64Url(JSON.stringify({ v: VERSION, k: KIND, l, q, o }));
}

/** The position a token names, or undefined for anything this server did not issue. */
export function decodeNoteCursor(token: string): NotePosition | undefined {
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

function positionOf(value: unknown): NotePosition | undefined {
  if (!isRecord(value) || value["v"] !== VERSION || value["k"] !== KIND) return undefined;
  const { l, q, o } = value;
  if (typeof l !== "string" || typeof q !== "string" || !isCount(o)) return undefined;
  return { libraryId: l, query: q, offset: o };
}
