// The Passages of one Book text, as calibre_search_in_book reports them. Excerpts and section titles
// are Book text, so each goes inside the Untrusted fence (one nonce per result); the text names the
// fence without its nonce. Pure. The tool maps it to its structuredContent.
import { describeOtherToolCursor, type InvalidCursor } from "../kernel/cursor.js";
import { oneLine } from "../kernel/one-line.js";
import { sectionLabelLine, type Place } from "../outline/place.js";
import type { Passage, PassageMode } from "./passages.js";
import type { InvalidPattern, PatternTimeout } from "./safe-regex.js";
import { UNTRUSTED_FENCE_LEGEND, type UntrustedFence } from "../book-text/untrusted-fence.js";
import type { Limit } from "../kernel/limit.js";

/** A Passage with the Place of its match, which the excerpt around it may start before (ADR-0059). */
export type PlacedPassage = Passage & Place;

export type BookPassages = {
  libraryId: string;
  bookId: number;
  format: string;
  query: string;
  mode: PassageMode;
  /** How many matches were found, up to MAX_MATCHES. */
  total: number;
  /** True when `total` is a lower bound: matching stopped at MAX_MATCHES. */
  totalCapped: boolean;
  totalChars: number;
  /** Number of the first Passage on this page, from 1; 0 when nothing matched. */
  first: number;
  passages: PlacedPassage[];
  /** Continues after the last Passage on this page; null on the last page. */
  nextCursor: string | null;
  /** What to try when nothing matched; null otherwise. */
  hint: string | null;
};

/** Passages a page shows, each excerpt a short window around its match (ADR-0010 result budget). */
export const BOOK_PASSAGES_LIMIT = { max: 30, default: 10, min: 1 } as const satisfies Limit;

/** Why calibre_search_in_book refused a Cursor: also another search's, or one of a text that changed. */
export type InvalidPassageCursor = InvalidCursor<"other_search" | "text_changed">;

/** How to read the fence, then where to read on. */
const LEGEND_AND_HINT = `${UNTRUSTED_FENCE_LEGEND} Read on with calibre_read_book at a Passage's offset.`;

const plural = (n: number): string => `${n} ${n === 1 ? "Passage" : "Passages"}`;

function summaryLine(found: BookPassages): string {
  const count = found.totalCapped ? `More than ${plural(found.total)}` : plural(found.total);
  const where = `in Book ${found.bookId} (${found.format}), Library ${found.libraryId}`;
  return `${count} matching "${oneLine(found.query)}" ${where} (${found.mode} match).`;
}

/** Which Passages this page shows, of how many. */
function shownLine({ first, passages, total, totalCapped }: BookPassages): string {
  const last = first + passages.length - 1;
  const which = last === first ? `Passage ${first}` : `Passages ${first}–${last}`;
  return `Showing ${which} of ${totalCapped ? "more than " : ""}${total}.`;
}

/** The last line: the Cursor for the next page, or the end, saying what a capped search leaves out. */
function lastLine(found: BookPassages): string {
  if (found.nextCursor !== null) return `Next: cursor ${found.nextCursor}`;
  if (!found.totalCapped) return "This is the last page.";
  return `This is the last page: the Passages after the first ${found.total} are not listed. Narrow the query to reach them.`;
}

/**
 * The excerpt as both channels fence it. The Section label is Book text, so it goes inside the fence with
 * the excerpt, as its first line (ADR-0010, ADR-0059).
 */
export function labelledExcerpt({ excerpt, section }: PlacedPassage): string {
  return section ? `${sectionLabelLine(section.label)}\n${excerpt}` : excerpt;
}

/** A Passage's line above its fence: its offset and, of its Place, what is known. */
function passageLine({ offset, pageLabel, section }: PlacedPassage): string {
  const page = pageLabel === null ? "" : `, PDF page ${pageLabel}`;
  const span = section ? `, section ${section.start}–${section.end} (its titles are the first line)` : "";
  return `- Passage at offset ${offset}${page}${span}:`;
}

/** The search as text: a summary, how to read the fence, one fenced excerpt per Passage, where the page sits. */
export function formatBookPassages(found: BookPassages, fence: UntrustedFence): string {
  const length = `The Book text has ${found.totalChars} characters.`;
  if (found.total === 0) return [summaryLine(found), found.hint ?? "", length].join("\n");
  const blocks = found.passages.map((p) => `${passageLine(p)}\n${fence.wrap(labelledExcerpt(p))}`);
  return [summaryLine(found), LEGEND_AND_HINT, ...blocks, length, shownLine(found), lastLine(found)].join("\n");
}

const SEARCH_AGAIN = "To go on, search again without a cursor.";

/** What the model reads when a Passage Cursor was refused: why, and how to get a good one. */
export function describeInvalidPassageCursor(error: InvalidPassageCursor): string {
  switch (error.reason) {
    case "unreadable":
      return `This cursor was not issued by calibre_search_in_book, or it was changed. Pass the cursor exactly as the last result gave it. ${SEARCH_AGAIN}`;
    case "other_search":
      return `This cursor continues another search: another Book, Format, Library, query or mode. Pass it with the same book_id, query and mode (and format and library_id, if any) it came from. ${SEARCH_AGAIN}`;
    case "text_changed":
      return `The Book's text changed since this cursor was issued (the Book was converted again), so its Passages are no longer the same. ${SEARCH_AGAIN}`;
    case "other_tool":
      return describeOtherToolCursor(error.tool, "calibre_search_in_book");
  }
}

/** What the model reads when a pattern was refused. */
export function describeInvalidPattern(error: InvalidPattern): string {
  return `The pattern ${JSON.stringify(error.pattern)} was refused: ${error.reason}. Use mode literal for a phrase or keyword for words close together, or simplify the regex (no repeated group that holds a quantifier or a |, no backreferences).`;
}

/** What the model reads when a regex ran past its time limit. */
export function describePatternTimeout(error: PatternTimeout): string {
  return `The pattern ${JSON.stringify(error.pattern)} took longer than ${error.seconds} s on this Book text and was stopped. Use mode literal or keyword, or a simpler regex with fewer .* parts.`;
}
