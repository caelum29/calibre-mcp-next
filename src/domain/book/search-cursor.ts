// The Cursor of a search (GLOSSARY: Cursor, Handle): an opaque token that names where the next
// page of one search starts, bound to its Library, expression and sort. It carries everything needed
// to continue, so no server-side state is kept. Unsigned by choice: a forged offset only pages the
// same search, which the caller could ask for anyway. The token format is the kernel's (#389).
import { decodePosition, encodeCursor, isCount, type InvalidCursor } from "../kernel/cursor.js";
import type { JsonObject } from "../kernel/json.js";
import { BOOK_SORTS, type BookSort } from "./search.js";

/** Where a page of a search starts. */
export interface SearchPosition {
  libraryId: string;
  query: string;
  offset: number;
  sort: BookSort;
}

export function encodeSearchCursor(position: SearchPosition): string {
  const { libraryId: l, query: q, offset: o, sort: s } = position;
  return encodeCursor("calibre_find_books", { l, q, o, s });
}

/** The position a token names, or why it was refused. */
export function decodeSearchCursor(token: string): SearchPosition | InvalidCursor {
  return decodePosition(token, "calibre_find_books", positionOf);
}

const isSort = (value: unknown): value is BookSort => BOOK_SORTS.some((sort) => sort === value);

function positionOf({ l, q, o, s }: JsonObject): SearchPosition | undefined {
  if (typeof l !== "string" || typeof q !== "string" || !isCount(o) || !isSort(s)) return undefined;
  return { libraryId: l, query: q, offset: o, sort: s };
}
