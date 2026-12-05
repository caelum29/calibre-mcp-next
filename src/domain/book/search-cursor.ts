// The Cursor of a search (GLOSSARY: Cursor, Handle): an opaque token that names where the next
// page of one search starts, bound to its Library and expression. It carries everything needed
// to continue, so no server-side state is kept. Not signed: a forged offset only pages the same
// search, which the caller could ask for anyway. Pure: base64url over JSON, no node: imports.

import { fromBase64Url, toBase64Url } from "../kernel/base64url.js";
import type { BookSort } from "./search.js";

/** Where a page of a search starts. */
export interface SearchPosition {
  libraryId: string;
  query: string;
  offset: number;
  sort?: BookSort;
}

/** Bump when the token's shape changes: older tokens are then refused, never misread. */
const VERSION = 1;

export function encodeSearchCursor(position: SearchPosition): string {
  return toBase64Url(JSON.stringify({ v: VERSION, l: position.libraryId, q: position.query, o: position.offset }));
}

/** The position a token names, or undefined for anything this server did not issue. */
export function decodeSearchCursor(token: string): SearchPosition | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(fromBase64Url(token));
  } catch {
    return undefined;
  }
  return isToken(parsed) ? { libraryId: parsed.l, query: parsed.q, offset: parsed.o } : undefined;
}

function isToken(value: unknown): value is { v: number; l: string; q: string; o: number } {
  if (typeof value !== "object" || value === null) return false;
  if (!("v" in value && "l" in value && "q" in value && "o" in value)) return false;
  const { v, l, q, o } = value;
  return v === VERSION && typeof l === "string" && typeof q === "string" && Number.isSafeInteger(o) && Number(o) >= 0;
}
