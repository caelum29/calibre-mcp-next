// One window of a Book text, as calibre_read_book reports it, with its Place (ADR-0059). Book text, the
// Section label included, goes inside the Untrusted fence (calibre-mcp #643), which the text names
// without its nonce, so a real closing delimiter appears only where a fence ends. Pure.
import { UNTRUSTED_FENCE_LEGEND, type UntrustedFence } from "../book-text/untrusted-fence.js";
import { formatUnreadFigures, formatWindowFigures, type WindowFigures } from "../figures/window-figures.js";
import { describeOtherToolCursor, type InvalidCursor } from "../kernel/cursor.js";
import type { Limit } from "../kernel/limit.js";
import { bookPlaces, placeAt, sectionLabelLine, type Place, type PlacedText } from "../outline/place.js";

export type BookWindow = Place & {
  libraryId: string;
  bookId: number;
  format: string;
  /** Character offset of the window's first character in the Book text. */
  start: number;
  /** Offset just past the window's last character. */
  end: number;
  totalChars: number;
  text: string;
  /** Continues at `end`; null where the read ends: its until, else the end of the Book text. */
  nextCursor: string | null;
  /** Absent when none is placed in the window, or they could not be read. */
  figures?: WindowFigures;
  /** Set when they could not be read, so that the window is not taken for one without any. */
  figuresUnread?: true;
};

/**
 * Window length in characters. The window appears twice (text and structuredContent), so 12,000
 * characters stays near the ADR-0010 budget of about 8K tokens.
 */
export const WINDOW_CHARS_LIMIT = { max: 12_000, default: 8000, min: 500 } as const satisfies Limit;

/** Why calibre_read_book refused a Cursor: also another Book's, or one of a text that changed. */
export type InvalidReadCursor = InvalidCursor<"other_book" | "text_changed">;

/**
 * Why the place to read from is not one: both a cursor and an offset, an until that leaves nothing to
 * read, or an offset outside the text.
 */
export type InvalidPosition =
  | { code: "invalid_position"; reason: "cursor_and_offset" }
  | { code: "invalid_position"; reason: "until_not_after_offset"; offset: number; until: number }
  | { code: "invalid_position"; reason: "out_of_range"; offset: number; totalChars: number };

/** The Place of a window: of its first character that is not white space (ADR-0059). */
export function windowPlace(book: PlacedText, { start, slice }: { start: number; slice: string }): Place {
  // a window after a Cursor starts with the space or page break after a sentence, which the section before holds
  return placeAt(bookPlaces(book), start + Math.max(0, slice.search(/\S/)));
}

/** Where the window starts; a part of the Place that is not known is not mentioned. */
function placeLines({ section, pageLabel }: BookWindow, fence: UntrustedFence): string[] {
  if (section === null) return pageLabel === null ? [] : [`Starts on PDF page ${pageLabel}.`];
  const page = pageLabel === null ? "" : ` on PDF page ${pageLabel},`;
  const line = `Starts${page} in section ${section.start}–${section.end}, titled:`;
  return [line, fence.wrap(sectionLabelLine(section.label)), "The window:"];
}

/** The last line: the next Cursor, or why there is none. */
function lastLine({ nextCursor, end, totalChars }: BookWindow): string {
  if (nextCursor !== null) return `Next: cursor ${nextCursor}`;
  // only an until ends a read before the end of the text
  return end < totalChars ? `Reached until: the Book goes on at offset ${end}.` : "End of the Book text.";
}

/**
 * The window as text: where it sits in the Book text, how to read the fence, the Place it starts at, the
 * window inside `fence`, its Figures, then the next Cursor or where the read ended.
 */
export function formatBookWindow(window: BookWindow, fence: UntrustedFence): string {
  const { bookId, format, start, end, totalChars, libraryId } = window;
  return [
    `Book ${bookId} (${format}), characters ${start} to ${end} of ${totalChars} in Library ${libraryId}.`,
    UNTRUSTED_FENCE_LEGEND,
    ...placeLines(window, fence),
    fence.wrap(window.text),
    ...(window.figures ? formatWindowFigures(window.figures, window, fence) : []),
    ...(window.figuresUnread ? [formatUnreadFigures(window)] : []),
    lastLine(window),
  ].join("\n");
}

const RESTART = "To go on, read from the start (call again without cursor) or give an offset.";

/** What the model reads when a Cursor was refused: why, and how to get a good one. */
export function describeInvalidReadCursor(error: InvalidReadCursor): string {
  switch (error.reason) {
    case "unreadable":
      return `This cursor was not issued by calibre_read_book, or it was changed. Pass the cursor exactly as the last result gave it. ${RESTART}`;
    case "other_book":
      return `This cursor continues another Book, Format or Library. Pass it with the same book_id (and format and library_id, if any) it came from. ${RESTART}`;
    case "text_changed":
      return `The Book's text changed since this cursor was issued (the Book was converted again), so its offset no longer points to the same place. ${RESTART}`;
    case "other_tool":
      return describeOtherToolCursor(error.tool, "calibre_read_book");
  }
}

/** What a call gave beside `until` that may exclude it. */
export interface BesideUntil {
  cursor?: string | undefined;
  until?: number | undefined;
  maxChars?: number | undefined;
}

/** What the model reads when `until` came with a parameter that excludes it: which to drop; else undefined. */
export function describeExcludedByUntil({ cursor, until, maxChars }: BesideUntil): string | undefined {
  if (until === undefined) return undefined;
  if (cursor !== undefined) {
    return "Pass either cursor or until, not both. Drop until: where to stop comes with the cursor. To stop elsewhere, pass offset and until without a cursor.";
  }
  if (maxChars === undefined) return undefined;
  return `Pass either until or max_chars, not both. Drop max_chars: without it, a window with until has the largest size, ${WINDOW_CHARS_LIMIT.max} characters.`;
}

/** What the model reads when the place to read from is not one. */
export function describeInvalidPosition(error: InvalidPosition): string {
  switch (error.reason) {
    case "cursor_and_offset":
      return "Pass either cursor or offset, not both: the cursor already says where to continue.";
    case "until_not_after_offset":
      return `until ${error.until} is not after offset ${error.offset}, so there is nothing to read. Pass an until greater than ${error.offset}, such as the section's end, or leave until out.`;
    case "out_of_range":
      return `Offset ${error.offset} is outside the Book text (${error.totalChars} characters). Pass an offset from 0 to ${error.totalChars - 1}, or read from the start without one.`;
  }
}
