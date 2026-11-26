// The Cursor of calibre_read_book. Stub for the failing test of #21.

/** Where the next window of one Book text starts, and which text it belongs to. */
export interface ReadPosition {
  libraryId: string;
  bookId: number;
  /** Lower case, as BookTextSource names it. */
  format: string;
  /** Length of the Book text the offset counts into. */
  textLength: number;
  offset: number;
}

export function encodeReadCursor(_position: ReadPosition): string {
  return "";
}

export function decodeReadCursor(_token: string): ReadPosition | undefined {
  return undefined;
}
