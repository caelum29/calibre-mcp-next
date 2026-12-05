// The Cursor of a search (GLOSSARY: Cursor, Handle): an opaque token that names where the next
// page of one search starts, bound to its Library, expression and sort. It carries everything needed
// to continue, so no server-side state is kept. Not signed: a forged offset only pages the same
// search, which the caller could ask for anyway. Pure: base64url over JSON, no node: imports.

import { fromBase64Url, toBase64Url } from "../kernel/base64url.js";
import { BOOK_SORTS, DEFAULT_BOOK_SORT, type BookSort } from "./search.js";

/** Where a page of a search starts. */
export interface SearchPosition {
  libraryId: string;
  query: string;
  offset: number;
  sort: BookSort;
}

/** Bump when the token's shape changes: older tokens are then refused, never misread. */
const VERSION = 1;

export function encodeSearchCursor(position: SearchPosition): string {
  const { libraryId, query, offset, sort } = position;
  return toBase64Url(JSON.stringify({ v: VERSION, l: libraryId, q: query, o: offset, s: sort }));
}

/** The position a token names, or undefined for anything this server did not issue. */
export function decodeSearchCursor(token: string): SearchPosition | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(fromBase64Url(token));
  } catch {
    return undefined;
  }
  if (!isToken(parsed)) return undefined;
  // A token from before #179 has no sort: it was issued for Calibre's default order, by title.
  const sort = parsed.s ?? DEFAULT_BOOK_SORT;
  return isSort(sort) ? { libraryId: parsed.l, query: parsed.q, offset: parsed.o, sort } : undefined;
}

const isSort = (value: unknown): value is BookSort => BOOK_SORTS.some((sort) => sort === value);

function isToken(value: unknown): value is { v: number; l: string; q: string; o: number; s?: unknown } {
  if (typeof value !== "object" || value === null) return false;
  if (!("v" in value && "l" in value && "q" in value && "o" in value)) return false;
  const { v, l, q, o } = value;
  return v === VERSION && typeof l === "string" && typeof q === "string" && Number.isSafeInteger(o) && Number(o) >= 0;
}
