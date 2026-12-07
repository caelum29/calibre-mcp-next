// The Cursor of calibre_search_notes (GLOSSARY: Cursor, #181): an opaque token for the next page of one
// Note search, bound to its Library and query, so it pages that search and nothing else. Unsigned by
// choice: a forged offset only pages the same search, which the caller could ask for anyway. The token
// format is the kernel's (#389).
import { decodeCursor, encodeCursor, isCount, type InvalidCursor } from "../kernel/cursor.js";
import type { JsonObject } from "../kernel/json.js";

/** Where the next page of one Note search starts, and which search it belongs to. */
export interface NotePosition {
  libraryId: string;
  query: string;
  offset: number;
}

const KIND = "calibre_search_notes";

/** The token for `position`. */
export function encodeNoteCursor(position: NotePosition): string {
  const { libraryId: l, query: q, offset: o } = position;
  return encodeCursor(KIND, { l, q, o });
}

/** The position a token names, or why it was refused. */
export function decodeNoteCursor(token: string): NotePosition | InvalidCursor {
  const fields = decodeCursor(token, KIND);
  if (!fields.ok) return fields.error;
  return positionOf(fields.value) ?? { code: "invalid_cursor", reason: "unreadable" };
}

function positionOf({ l, q, o }: JsonObject): NotePosition | undefined {
  if (typeof l !== "string" || typeof q !== "string" || !isCount(o)) return undefined;
  return { libraryId: l, query: q, offset: o };
}
