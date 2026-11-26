// One window of a Book text, as calibre_read_book reports it. Stub for the failing test of #21.
import type { UntrustedFence } from "./untrusted-fence.js";

export type BookWindow = {
  libraryId: string;
  bookId: number;
  format: string;
  /** Character offset of the window's first character in the Book text. */
  start: number;
  /** Offset just past the window's last character. */
  end: number;
  totalChars: number;
  text: string;
  /** Continues at `end`; null at the end of the Book text. */
  nextCursor: string | null;
};

/** Why a Cursor was refused. */
export interface InvalidReadCursor {
  code: "invalid_cursor";
  reason: "unreadable" | "other_book" | "text_changed";
}

/** Why the place to read from is not one. */
export interface InvalidPosition {
  code: "invalid_position";
  reason: "cursor_and_offset" | "out_of_range";
  offset: number;
  totalChars: number;
}

export function formatBookWindow(_window: BookWindow, _fence: UntrustedFence): string {
  return "";
}

export function describeInvalidReadCursor(_error: InvalidReadCursor): string {
  return "";
}

export function describeInvalidPosition(_error: InvalidPosition): string {
  return "";
}
