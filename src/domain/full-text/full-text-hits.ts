// One Calibre full-text search, as `calibre_search_full_text` reports it: the matching Books with
// their snippets. Snippets are Book text, so the text puts them inside the Untrusted fence. Pure:
// the use-case in app/search-full-text.ts gathers the facts. The tool maps it to its
// structuredContent.
import type { ErrorCode } from "../kernel/error-codes.js";
import type { FtsIndexing } from "./full-text-matches.js";
import { describeUnknownNamedSearch, type UnknownNamedSearch } from "../library/named-searches.js";
import type { Book } from "../book/book.js";
import { bookLine } from "../book/book-line.js";
import { publicationYear } from "../book/calendar-day.js";
import { oneLine } from "../kernel/one-line.js";
import { sentExpressionLine } from "../book/sent-expression.js";
import { fenceLongWithLegend, type FenceLongValue } from "../book-text/long-value.js";
import { UNTRUSTED_FENCE_LEGEND, type UntrustedFence } from "../book-text/untrusted-fence.js";
import { describeOtherToolCursor, type InvalidCursor } from "../kernel/cursor.js";
import type { Limit } from "../kernel/limit.js";

export type FullTextHit = {
  id: number;
  title: string;
  authors: string[];
  /** Snippets of the Book's text, each match between `>>` and `<<`; null when not fetched. */
  snippets: string[] | null;
  /** The year the Book was published; absent when it has no date or the read of the years failed. */
  publishedYear?: number;
};

export type FullTextHits = {
  libraryId: string;
  query: string;
  /** The Search expression that limited the Books searched; absent when none did. */
  within?: string;
  /** `within` as sent to Calibre, when a rewrite changed it (ADR-0042); absent or null when not. */
  sentWithin?: string | null;
  /** The Search hints of `within`, in their fixed order; absent or empty when nothing looks wrong. */
  hints?: string[];
  /** How many Books `within` selects, counted only when none of them matched. */
  withinSelects?: number;
  /** How many Books match in all. */
  total: number;
  /** Where this page starts in the ranked list; absent on the first page and on a count (limit 0). */
  offset?: number;
  /** The Cursor for the next page; absent on the last. */
  nextCursor?: string;
  /** How many Books matched on the page the Cursor came from, when that differs from `total`. */
  previousTotal?: number;
  /** The best `limit` of them, best first. */
  books: FullTextHit[];
  indexing: FtsIndexing;
  /** Why snippet fetching stopped early, so later Books have none; null when it did not. */
  snippetsStoppedBy: SnippetsStop | null;
  /** Why the Books have no years: the code of the failed read; for the Server log, never for the model. */
  yearsFailure?: ErrorCode;
};

/** Each Book with the year from its record in `records`; one without a record or a date gets none. */
export function withYears(books: FullTextHit[], records: readonly Pick<Book, "id" | "published">[]): FullTextHit[] {
  const years = new Map(records.map((record) => [record.id, publicationYear(record.published)]));
  return books.map((book) => {
    const year = years.get(book.id);
    return year === undefined ? book : { ...book, publishedYear: year };
  });
}

/** Why snippets stopped: Calibre's failure, or the time budget of a page (#447). */
export type SnippetsStop = ErrorCode | "time_budget";

/** How long fetching the snippets of one page may take, from its first request; the rest of the page goes without. */
export const FULL_TEXT_SNIPPET_BUDGET_MS = 30_000;

/**
 * Books a page shows. Snippets cost Calibre 0.3–4 s per large Book (measured on the Old server), one
 * Book at a time, so the default stays small and FULL_TEXT_SNIPPET_BUDGET_MS cuts a large page short
 * (#447); 0 gives only the count.
 */
export const FULL_TEXT_HITS_LIMIT = { max: 50, default: 5, min: 0 } as const satisfies Limit;

/** How to read the fence, then how a snippet marks its match. */
const LEGEND_AND_HINT = `${UNTRUSTED_FENCE_LEGEND} >>…<< marks a match.`;

const plural = (n: number): string => `${n} ${n === 1 ? "Book" : "Books"}`;

/** The Book's line, then its snippets inside the fence, blank-line separated. */
function hitText(book: FullTextHit, fence: UntrustedFence, fenceLong: FenceLongValue): string {
  const year = book.publishedYear === undefined ? "" : ` (${book.publishedYear})`;
  const line = `${bookLine(book, fenceLong)}${year}`;
  if (book.snippets === null) return `${line}\n  (no snippets: fetching stopped before this Book)`;
  if (book.snippets.length === 0) return `${line}\n  (no snippet)`;
  return `${line}\n${fence.wrap(book.snippets.join("\n\n"))}`;
}

/** A count (limit 0): matches, and no page of them asked for. */
const isCountOnly = ({ books, total, offset }: FullTextHits): boolean =>
  books.length === 0 && total > 0 && offset === undefined;

/** A page that starts past the last match: the list is shorter than the Cursor's search was. */
const isPastEnd = ({ books, total, offset }: FullTextHits): boolean =>
  books.length === 0 && total > 0 && offset !== undefined;

/** Which Books of the list the page shows, when that is not all of them. */
function showing({ books, total, offset }: FullTextHits): string {
  if (books.length === 0) return "";
  if (offset === undefined) return books.length < total ? `; showing the best ${books.length}` : "";
  return `; showing Books ${offset + 1}–${offset + books.length} (offset ${offset})`;
}

function summaryLine(hits: FullTextHits): string {
  const scope = hits.within === undefined ? "" : ` within ${oneLine(hits.within)}`;
  if (isPastEnd(hits)) {
    const verb = hits.total === 1 ? "matches" : "match";
    return `No Books from offset ${hits.offset} on: ${plural(hits.total)} ${verb} ${oneLine(hits.query)}${scope} in Library ${hits.libraryId} in all. Search again without a cursor.`;
  }
  return `${plural(hits.total)} matching ${oneLine(hits.query)}${scope} in Library ${hits.libraryId} (Calibre full-text search)${showing(hits)}.`;
}

/** Said when the match list is not the one the Cursor came from (#447), and for a count (limit 0). */
function pagingLines(hits: FullTextHits): string[] {
  const lines: string[] = [];
  if (hits.previousTotal !== undefined) {
    lines.push(
      `The match list changed since the last page (was ${hits.previousTotal}, now ${hits.total}): a Book may repeat or be skipped. Search again without a cursor for a consistent list.`,
    );
  }
  if (isCountOnly(hits)) {
    lines.push("None listed for limit 0: pass a limit above 0 to list them.");
  }
  return lines;
}

/** The Cursor of the next page, or that this is the last one of a search paged with a Cursor. */
function cursorLine({ nextCursor, offset, books }: FullTextHits): string[] {
  if (nextCursor !== undefined) return [`Next: cursor ${nextCursor}`];
  return offset !== undefined && books.length > 0 ? ["This is the last page."] : [];
}

/** The sent `within` when it differs, then its Search hints (#468), as calibre_find_books puts them. */
function withinLines({ within, sentWithin, hints }: FullTextHits): string[] {
  const sent =
    within === undefined || sentWithin === undefined || sentWithin === null
      ? []
      : [sentExpressionLine(within, sentWithin, "`within`")];
  return [...sent, ...(hints ?? [])];
}

/** For no match within an expression: whether it selects no Book, or its Books do not match (#467). */
function noMatchWithinLines({ withinSelects, libraryId, query }: FullTextHits): string[] {
  if (withinSelects === undefined) return [];
  if (withinSelects === 0) {
    return [`\`within\` selects 0 Books in Library ${libraryId}: check it with calibre_find_books.`];
  }
  return [`${plural(withinSelects)} searched; none mentions ${oneLine(query)}.`];
}

/** What may be missing: unindexed Book files, Books past the limit, snippets not fetched. */
function notes(hits: FullTextHits): string[] {
  const { left, total } = hits.indexing;
  const lines = [
    left > 0
      ? `Calibre has ${left} of ${total} Book files still to index for full-text search, so some matches may be missing.`
      : `Calibre has indexed all ${total} Book files (${left} left).`,
  ];
  const { books, offset } = hits;
  if (offset === undefined && books.length > 0 && books.length < hits.total) {
    lines.push(`Pass a higher limit (up to ${FULL_TEXT_HITS_LIMIT.max}) to see more Books, or narrow the query.`);
  }
  if (hits.snippetsStoppedBy === "time_budget") {
    const withSnippets = books.filter((b) => b.snippets !== null).length;
    lines.push(
      `Snippets stopped at the time budget: ${withSnippets} of ${books.length} Books have snippets. For a Book without, pass its book_id to calibre_search_in_book for its passages.`,
    );
  } else if (hits.snippetsStoppedBy !== null) {
    lines.push(
      `Snippets stopped early (${hits.snippetsStoppedBy}): Calibre did not give them in time. The Books listed are still matches; search again for their snippets.`,
    );
  }
  return lines;
}

/**
 * The search as text: a summary line, how to read the fence, one block per Book with its
 * snippets inside `fence`, then notes on what may be missing.
 */
export function formatFullTextHits(hits: FullTextHits, fence: UntrustedFence): string {
  const head = [summaryLine(hits), ...withinLines(hits), ...pagingLines(hits)];
  if (hits.total === 0) return [...head, ...noMatchWithinLines(hits), ...notes(hits)].join("\n");
  const fenced = hits.books.some((b) => b.snippets !== null && b.snippets.length > 0);
  const long = fenceLongWithLegend((text) => fence.wrap(text));
  const blocks = hits.books.map((b) => hitText(b, fence, long.fenceLong));
  // a long title or author needs the legend on a page without snippets too (#631)
  const legend = fenced ? [LEGEND_AND_HINT] : long.legend();
  return [...head, ...legend, ...blocks, ...cursorLine(hits), ...notes(hits)].join("\n");
}

/** A column operand (`title:`, `{title authors}:`) outside quoted phrases. */
const COLUMN_FILTER = /(?:^|[\s(])(?:\{[^}]*\}|[\p{L}\p{N}_#]+)\s*:/u;

/**
 * What the model reads when Calibre could not parse a full-text query (HTTP 422): Calibre's reason
 * and the fix. Calibre's FTS table has no title or author columns, so a column filter always fails.
 */
export function describeFtsQueryError(query: string, reason: string): string {
  const head = `Calibre full-text search could not parse the query ${JSON.stringify(query)}: ${reason}.`;
  if (COLUMN_FILTER.test(query.replaceAll(/"[^"]*"/g, ""))) {
    return `${head} Column filters such as title: are not supported: full-text search searches Book text only. To find Books by title, author or tag, use calibre_find_books.`;
  }
  return `${head} Full-text search works; the syntax is the problem. Wrap a phrase in double quotes, or drop - and : from bare words; AND/OR/NOT go between terms (a NOT b), never first or last.`;
}

/** What the model reads when Calibre could not parse \`within\` (#467): the full-text query is not at fault. */
export function describeInvalidWithin(
  within: string,
  unknownName?: UnknownNamedSearch,
  calibreReason?: string,
): string {
  const head = `Calibre could not parse \`within\` ${JSON.stringify(within)}, a Calibre search expression as calibre_find_books' query takes`;
  if (unknownName) return `${head}: ${describeUnknownNamedSearch(unknownName)}`;
  const why = calibreReason === undefined ? "" : `: ${calibreReason}`;
  return `${head}${why}. Check its quotes and parentheses, and that every vl: or search: name in it exists in the Library.`;
}

/** Why calibre_search_full_text refused a cursor, and how to go on. */
export function describeFullTextCursor(error: InvalidCursor<"other_search">): string {
  switch (error.reason) {
    case "unreadable":
      return "This cursor was not issued by calibre_search_full_text of this server. Pass the cursor exactly as the last result gave it, or search again without one.";
    case "other_search":
      return "This cursor continues a different search (another query, within or library_id). Pass only the cursor, or the same query, within and library_id it came from, or search again without one.";
    case "other_tool":
      return describeOtherToolCursor(error.tool, "calibre_search_full_text");
  }
}

/** What the model reads when a call gave neither a query nor a cursor to take one from (#447). */
export const DESCRIBE_NO_FULL_TEXT_QUERY =
  "calibre_search_full_text needs a query: the words to find in the text of Books. Only a call with the cursor of an earlier page of the same search may leave it out.";
