// The Cursor of calibre_search_in_book (GLOSSARY: Cursor, #148): an opaque token for the next page
// of one search inside one Book text. Like the read Cursor it is bound to the Library, Book,
// Format and the text's length, and also to the query and its mode, so it cannot page another
// search, and a re-converted Book is refused instead of paged from shifted matches. Not signed: a
// checksum catches edited and hand-made tokens. Pure: base64url over JSON.
import { fromBase64Url, toBase64Url } from "../kernel/base64url.js";
import { fnv1a } from "../kernel/checksum.js";
import type { JsonObject } from "../kernel/json.js";
import { PASSAGE_MODES, type PassageMode } from "./passages.js";

/** Where the next page of one search inside a Book text starts, and which search it belongs to. */
export interface PassagePosition {
  libraryId: string;
  bookId: number;
  /** Lower case, as BookTextSource names it. */
  format: string;
  mode: PassageMode;
  query: string;
  /** Length of the Book text the matches were found in. */
  textLength: number;
  /** Index of the next Passage among all matches, from 0. */
  next: number;
}

/** Bump when the token's shape changes: older tokens are then refused, never misread. */
const VERSION = 1;

const checksum = (p: PassagePosition): string =>
  fnv1a(JSON.stringify([p.libraryId, p.bookId, p.format, p.mode, p.query, p.textLength, p.next]));

/** The token for `position`. */
export function encodePassageCursor(position: PassagePosition): string {
  const { libraryId: l, bookId: b, format: f, mode: m, query: q, textLength: n, next: i } = position;
  return toBase64Url(JSON.stringify({ v: VERSION, l, b, f, m, q, n, i, c: checksum(position) }));
}

/** The position a token names, or undefined for anything this server did not issue as it is. */
export function decodePassageCursor(token: string): PassagePosition | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(fromBase64Url(token));
  } catch {
    return undefined;
  }
  const position = positionOf(parsed);
  return position && isRecord(parsed) && parsed["c"] === checksum(position) ? position : undefined;
}

const isRecord = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isCount = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0;

const isMode = (value: unknown): value is PassageMode => PASSAGE_MODES.some((mode) => mode === value);

function positionOf(value: unknown): PassagePosition | undefined {
  if (!isRecord(value) || value["v"] !== VERSION) return undefined;
  const { l, b, f, m, q, n, i } = value;
  if (typeof l !== "string" || typeof f !== "string" || f === "" || typeof q !== "string" || !isMode(m)) {
    return undefined;
  }
  // Matches do not overlap and are never empty, so there are no more of them than characters.
  if (!isCount(b) || !isCount(n) || !isCount(i) || i > n) return undefined;
  return { libraryId: l, bookId: b, format: f, mode: m, query: q, textLength: n, next: i };
}
