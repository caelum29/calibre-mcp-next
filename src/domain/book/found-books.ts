// One page of a Book search, as `calibre_find_books` reports it. Pure: the use-case in
// app/find-books.ts gathers the facts. The tool maps it to its structuredContent.
import { fenceLongValues, type FenceLongValue } from "../book-text/long-value.js";
import { UNTRUSTED_FENCE_LEGEND, type UntrustedFence } from "../book-text/untrusted-fence.js";
import type { Book, BookSnapshot, BookSummary } from "./book.js";
import { describeOtherToolCursor } from "../kernel/cursor.js";
import { oneLine } from "../kernel/one-line.js";
import { bookLine } from "./book-line.js";
import { COMMENTS_FIELD, commentsExcerpt } from "./comments-excerpt.js";
import { includedNames } from "./include.js";
import type { OtherSearch } from "./search-cursor.js";
import { sentExpressionLine } from "./sent-expression.js";
import type { BookSort } from "./search.js";
import { describeSortOrder, sortTerms } from "./sort.js";
import { sortKeyOf, type SortField, type SortKey, type SortValue } from "./sort-key.js";
import { standardField } from "./standard-fields.js";
import type { Limit } from "../kernel/limit.js";

/** The Fields of a Book a page can be sorted by, beyond its summary, as the Book summaries read gives them. */
type SortedFields = Pick<
  BookSnapshot,
  "series" | "rating" | "published" | "lastModified" | "customFields" | "publisher" | "tags" | "languages"
>;

/**
 * A Book of the page: its summary, when it was added (#179) and the Fields a Sort can show (#392).
 * A Field left out shows as no value. Its Comments are HTML as stored, shown only as a fenced excerpt (#680).
 */
export interface FoundBook extends BookSummary, Pick<Book, "added" | "comments">, Partial<SortedFields> {}

export type FoundBooks = {
  libraryId: string;
  /** The Calibre search expression as given; empty matches every Book. */
  query: string;
  /** The order of the Books, as the Sort's parsed form: `title`, `newest`, or Fields (`-pubdate`). */
  sort: BookSort;
  /** How many Books match in all, across every page. */
  total: number;
  /** Position of this page's first Book among all matches, from 0. */
  offset: number;
  books: FoundBook[];
  /** The Fields each Book line shows, in their parsed form (`rating,tags`); absent when none. */
  include?: string;
  /** How many characters of each Book's Comments the page shows; absent for the default. */
  commentsChars?: number;
  /** Continues the search at the next page; null on the last page and for a count (limit 0). */
  nextCursor: string | null;
  /** The Search hints of the expression, in their fixed order; empty when nothing looks wrong. */
  hints: string[];
  /** The expression sent to Calibre when it differs from `query`: ISBNs in both forms (#237), regexes escaped again (#465). */
  sentQuery: string | null;
};

/**
 * Books a page lists: bookLine's title and author caps keep a page of 50 inside the result budget
 * (ADR-0010); `limit` 0 gives only how many match.
 */
export const FOUND_BOOKS_LIMIT = { max: 50, default: 20, min: 0 } as const satisfies Limit;

/** Why calibre_find_books refused a cursor: also `other_search`, a cursor of another search. */
export type InvalidSearchCursor = OtherSearch;

/** What a Cursor of another search says differs, by whether the call repeats another `include` too. */
const OTHER_SEARCH = {
  none: { differs: "another query, sort or library_id", repeat: "query, sort and library_id" },
  alone: { differs: "another include", repeat: "query, sort, include and library_id" },
  with_others: { differs: "another query, sort, include or library_id", repeat: "query, sort, include and library_id" },
  comments_alone: { differs: "another comments_chars", repeat: "query, sort, include, comments_chars and library_id" },
  comments_with_others: {
    differs: "another query, sort, include, comments_chars or library_id",
    repeat: "query, sort, include, comments_chars and library_id",
  },
} as const;

/** Which wording names what a call repeated differently: `comments_chars` outranks `include`. */
function otherSearchOf(error: OtherSearch): keyof typeof OTHER_SEARCH {
  if (error.commentsChars !== undefined) return `comments_${error.commentsChars}`;
  return error.include ?? "none";
}

function describeOtherSearch({ differs, repeat }: (typeof OTHER_SEARCH)[keyof typeof OTHER_SEARCH]): string {
  return `This cursor continues a different search (${differs}). Pass only the cursor, or the same ${repeat} it came from, or search again without one.`;
}

/** What the model reads when calibre_find_books refused a cursor: why, and how to go on. */
export function describeInvalidCursor(error: InvalidSearchCursor): string {
  switch (error.reason) {
    case "unreadable":
      return "This cursor was not issued by this server, or by an older version of it. Pass the cursor exactly as the last result gave it, or search again without one.";
    case "other_search":
      return describeOtherSearch(OTHER_SEARCH[otherSearchOf(error)]);
    case "other_tool":
      return describeOtherToolCursor(error.tool, "calibre_find_books");
  }
}

const plural = (n: number): string => `${n} ${n === 1 ? "Book" : "Books"}`;

/**
 * The Field with lower-case lookup name `key`, as `book` holds it: a standard Field, or a custom column
 * the Book carries with its datatype. Undefined for a Field the Book summaries read does not give (`size`).
 */
function fieldOf(book: FoundBook, key: string): { field: SortField; value: SortValue } | undefined {
  const standard = standardField(key);
  if (standard !== undefined) {
    const { shows } = standard;
    return shows === undefined ? undefined : { field: { key, datatype: shows.datatype }, value: shows.value(book) };
  }
  const custom = book.customFields?.find((field) => field.key === key);
  return custom === undefined ? undefined : { field: { key, datatype: custom.datatype }, value: custom };
}

/** The first Field of a Sort, by its lookup name in lower case. */
const sortedName = (sort: BookSort): string => (sortTerms(sort)[0]?.field ?? "").toLowerCase();

/** The value a Book of a page in `sort` is sorted by, as it shows it; null when there is nothing to add. */
function shownSortKey(book: FoundBook, sort: BookSort, fenceLong?: FenceLongValue): SortKey | null {
  const shown = fieldOf(book, sortedName(sort));
  return shown === undefined ? null : sortKeyOf(shown.field, shown.value, fenceLong);
}

/** A Book's sort key on the wire: the same value its line shows (#391), fenced as its line fences it (#630). */
export function foundSortKey(book: FoundBook, sort: BookSort, fenceLong?: FenceLongValue): string | null {
  return shownSortKey(book, sort, fenceLong)?.key ?? null;
}

/** A sort key as the text shows it: after its label when it has one (`added 2026-11-26T…`). */
const labelled = (shown: SortKey): string => (shown.label === undefined ? shown.key : `${shown.label} ${shown.key}`);

/** How one channel shows the Fields of an `include`: its long values, and a Book's Comments excerpt. */
export interface IncludedFieldShow {
  fenceLong: FenceLongValue;
  comments: (excerpt: string) => string;
}

// Comments are Book text: a Book line only points to the block under the list, so nothing a Comment says is on it.
const COMMENTS_ON_LINE = "below";

/**
 * One Field of a page's `include`, as `book` shows it: the words a sort key of the same Field shows
 * (ADR-0050), and the Comments as `show` puts their excerpt. Null for a column the Book no longer
 * carries, or one that holds long text by now.
 */
function includedValue(
  book: FoundBook,
  name: string,
  { show, commentsChars }: { show: Partial<IncludedFieldShow> | undefined; commentsChars: number | undefined },
): string | null {
  if (name === COMMENTS_FIELD) {
    return show?.comments?.(commentsExcerpt(book.comments, commentsChars)) ?? COMMENTS_ON_LINE;
  }
  const found = fieldOf(book, name);
  return found === undefined ? null : (sortKeyOf(found.field, found.value, show?.fenceLong)?.key ?? null);
}

/**
 * The Fields a Book shows for the page's `include`, lookup name to the value its line shows, in the
 * order named; null when the page shows none. Without `show.comments`, the Comments are the label of
 * a Book line.
 */
export function foundFields(
  book: FoundBook,
  page: Pick<FoundBooks, "include" | "commentsChars">,
  show?: Partial<IncludedFieldShow>,
): Record<string, string> | null {
  const fields = includedNames(page.include).flatMap((name) => {
    const value = includedValue(book, name, { show, commentsChars: page.commentsChars });
    return value === null ? [] : [[name, value] as const];
  });
  return fields.length === 0 ? null : Object.fromEntries(fields);
}

/** The value a Book's line shows for its Sort, unless `include` shows that Field in its own place. */
function sortKeyPart(book: FoundBook, found: FoundBooks, fenceLong?: FenceLongValue): string {
  if (includedNames(found.include).includes(sortedName(found.sort))) return "";
  const shown = shownSortKey(book, found.sort, fenceLong);
  return shown === null ? "" : ` — ${labelled(shown)}`;
}

/**
 * One Book's line, ending with the value it is sorted by (`added …` on a newest-first page, #179)
 * and the Fields of the page's `include`, each after its lookup name (#677).
 */
function foundBookLine(book: FoundBook, found: FoundBooks, fenceLong?: FenceLongValue): string {
  const fields = Object.entries(foundFields(book, found, fenceLong && { fenceLong }) ?? {}).map(
    ([name, value]) => ` — ${name} ${value}`,
  );
  return `${bookLine(book, fenceLong)}${sortKeyPart(book, found, fenceLong)}${fields.join("")}`;
}

/** ` matching <query> in Library <id>`, or ` in Library <id>` for the empty expression. */
function searchPhrase(found: FoundBooks): string {
  const matching = found.query === "" ? "" : ` matching ${oneLine(found.query)}`;
  return `${matching} in Library ${found.libraryId}`;
}

/** The line naming the expression sent to Calibre, when it is not the query (#237, #465). */
const sentLine = (found: FoundBooks): string[] =>
  found.sentQuery === null ? [] : [sentExpressionLine(found.query, found.sentQuery)];

/**
 * The page as text: a summary line with the total and the offset, the expression sent when it is
 * not the query, one line per Search hint, one line per Book, then the next cursor when there is one. `limit` tells a count
 * (0) from a page that came back empty. With `fence`, a long value is fenced and the fence legend
 * comes before the Books (#630).
 */
export function formatFoundBooks(found: FoundBooks, limit: number, fence?: UntrustedFence): string {
  const lines = pageLines(found, limit, fence);
  // Every page starts with its one summary line; the sent expression and the Search hints follow it.
  lines.splice(1, 0, ...sentLine(found), ...found.hints);
  return lines.join("\n");
}

/** The one fenced block under a page's list: each Book's Comments excerpt on a line, in list order (#680). */
function commentsBlock(found: FoundBooks, fence: UntrustedFence): string[] {
  if (!includedNames(found.include).includes(COMMENTS_FIELD)) return [];
  return [
    fence.wrap(
      found.books.map((book) => `Book ${book.id}: ${commentsExcerpt(book.comments, found.commentsChars)}`).join("\n"),
    ),
  ];
}

/** The page's Book lines and its Comments block, after the fence legend when either holds Book text in a fence. */
function bookLines(found: FoundBooks, fence?: UntrustedFence): string[] {
  const fenceLong = fence === undefined ? undefined : fenceLongValues((text) => fence.wrap(text));
  const lines = found.books.map((book) => foundBookLine(book, found, fenceLong));
  if (fence === undefined) return lines;
  const listed = [...lines, ...commentsBlock(found, fence)];
  const fenced = listed.some((line) => line.includes(fence.open));
  return fenced ? [UNTRUSTED_FENCE_LEGEND, ...listed] : listed;
}

function pageLines(found: FoundBooks, limit: number, fence?: UntrustedFence): string[] {
  const { total, offset, books } = found;
  const search = searchPhrase(found);
  if (total === 0) return [`0 Books${search}.`];
  if (limit === 0) return [`${plural(total)}${search}. None listed for limit 0: pass a limit above 0 to list them.`];
  if (books.length === 0) {
    return [`No Books from offset ${offset} on: ${plural(total)}${search} in all. Search again without a cursor.`];
  }
  const where = `offset ${offset}, Books ${offset + 1}–${offset + books.length}`;
  const lines = [
    `Showing ${books.length} of ${plural(total)}${search}${describeSortOrder(found.sort)} (${where}):`,
    ...bookLines(found, fence),
  ];
  lines.push(found.nextCursor === null ? "This is the last page." : `Next: cursor ${found.nextCursor}`);
  return lines;
}
