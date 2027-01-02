// What `calibre_list_category_items` says (#182): a page of a Category's items as text, each name inside
// the Untrusted fence with its Book count and calibre_find_books query, and the messages of its own
// failures. Pure: the tool picks which one to call.
import { fenceLongValues } from "../book-text/long-value.js";
import { describeContentServerError } from "../content-server/content-server-error.js";
import { UNTRUSTED_FENCE_LEGEND, type UntrustedFence } from "../book-text/untrusted-fence.js";
import { describeOtherToolCursor, type InvalidCursor } from "../kernel/cursor.js";
import type { CategoryNotFound, CategoryReadServerError, CategorySort, CategoryWithCount } from "./category.js";
import type { FoundCategoryItems, ListedCategoryItem } from "./found-category-items.js";
import type { Limit } from "../kernel/limit.js";
import type { InvalidPattern, PatternTimeout } from "../passages/safe-regex.js";

/** Items a page lists, each on one short line (ADR-0010 result budget); `limit` 0 gives only how many. */
export const CATEGORY_ITEMS_LIMIT = { max: 100, default: 50, min: 0 } as const satisfies Limit;

/** How each sort orders the items, as the summary line says it. */
const SORT_WORDS: Readonly<Record<CategorySort, string>> = {
  name: "A to Z",
  count: "most Books first",
  rating: "best rated first",
};

const plural = (count: number, one: string): string => `${count} ${one}${count === 1 ? "" : "s"}`;

/** `20 items`, or with a name_filter `2 of 1443 items match name_filter "martin"`, as written. */
function countOf({ total, nameFilter }: FoundCategoryItems): string {
  if (!nameFilter) return plural(total, "item");
  return `${total} of ${plural(nameFilter.categoryTotal, "item")} match name_filter "${nameFilter.pattern}"`;
}

/** `Tags (tags) in Library My_Books: 20 items, sort count (most Books first), offset 0`. */
function summaryOf(found: FoundCategoryItems): string {
  const { category, libraryId, sort, offset } = found;
  return `${category.name} (${category.key}) in Library ${libraryId}: ${countOf(found)}, sort ${sort} (${SORT_WORDS[sort]}), offset ${offset}`;
}

/** The hierarchy caveat: what Calibre lists of it, and so what a total or a name_filter saw. */
function hierarchyNote({ category, total, nameFilter }: FoundCategoryItems): string {
  return nameFilter
    ? `Calibre shows ${category.name} as a hierarchy: name_filter saw only its top-level items, and both counts cover only those. An item with a dot in its name (Fiction.Classic) is not matched.`
    : `Calibre shows ${category.name} as a hierarchy: this lists only its top-level items, and ${total} counts only those. An item with a dot in its name (Fiction.Classic) is not listed.`;
}

/** Why a page holds no items: no match, an empty Category, a count-only call, or an offset past the end. */
function emptyPage(found: FoundCategoryItems): string {
  if (found.total === 0 && found.nameFilter) {
    const none = "No item matches: loosen the pattern, or list without name_filter.";
    // the reader cannot tell a missing match from a sub-category item without the caveat
    return found.topLevelOnly ? `${none} ${hierarchyNote(found)}` : none;
  }
  if (found.total === 0) return "It has no items.";
  return found.offset === 0
    ? "Only the number was asked for (limit 0): pass a limit to list them."
    : `None from offset ${found.offset} on: list again without a cursor.`;
}

/** What would split a line in two; a tab does not, so it leaves a query bare. */
const LINE_BREAK = /[\n\v\f\r\u0085\u2028\u2029]/;

/**
 * An item's query as both channels show it (#871): it repeats the item's name, so a long one goes
 * inside the fence, as does one with a line break. It is never cut: the model copies it.
 */
export function shownQuery(query: string, wrap: (text: string) => string): string {
  return LINE_BREAK.test(query) ? wrap(query) : fenceLongValues(wrap)(query);
}

/** The line naming an item's Book count and query, then its name inside the fence. */
function itemText(item: ListedCategoryItem, fence: UntrustedFence): string {
  const query = item.query === null ? "no query" : `query: ${shownQuery(item.query, (text) => fence.wrap(text))}`;
  return `- ${plural(item.count, "Book")}, ${query}\n${fence.wrap(item.name)}`;
}

/** What the reader must know about the page beyond its items: a hierarchy, items without a query. */
function caveatsOf(found: FoundCategoryItems): string[] {
  const { category } = found;
  const hierarchy = found.topLevelOnly ? [hierarchyNote(found)] : [];
  const unsearchable = found.items.some((item) => item.query === null)
    ? [
        `Calibre has no exact search for an item of ${category.name} by its name, so its items carry no query: search calibre_find_books by the Field the item comes from instead.`,
      ]
    : [];
  return [...hierarchy, ...unsearchable];
}

/**
 * The page as text: a summary line, how to read the fence, one block per item with its count and query,
 * then the next cursor and how to list an item's Books.
 */
export function formatFoundCategoryItems(found: FoundCategoryItems, fence: UntrustedFence): string {
  const { items, offset } = found;
  if (items.length === 0) return `${summaryOf(found)}. ${emptyPage(found)}`;
  return [
    `${summaryOf(found)}, showing ${offset + 1}–${offset + items.length}:`,
    ...caveatsOf(found),
    UNTRUSTED_FENCE_LEGEND,
    ...items.map((item) => itemText(item, fence)),
    found.nextCursor === null ? "This is the last page." : `Next: cursor ${found.nextCursor}`,
    "To list an item's Books, pass its query to calibre_find_books.",
  ].join("\n");
}

const categoryLine = ({ key, name, items }: CategoryWithCount): string => `${key} (${name}, ${plural(items, "item")})`;

/** The Library has no Category of that name: its Categories with their item counts. */
export function describeCategoryNotFound(error: CategoryNotFound): string {
  const known = error.categories.map(categoryLine).join(", ");
  return `Library ${error.libraryId} has no Category ${JSON.stringify(error.requested)}. Its Categories, by lookup name: ${known}. Pass category as one of these lookup names, or as its display name. Calibre lists no Category that has no items.`;
}

/** Why calibre_list_category_items refused a cursor, and how to go on. */
export function describeCategoryCursor(error: InvalidCursor<"other_search">): string {
  switch (error.reason) {
    case "unreadable":
      return "This cursor was not issued by calibre_list_category_items of this server. Pass the cursor exactly as the last result gave it, or list again without one.";
    case "other_search":
      return "This cursor continues a different list (another category, sort, name_filter or library_id). Pass the same category, sort and library_id it came from, and its name_filter or none, or list again without a cursor.";
    case "other_tool":
      return describeOtherToolCursor(error.tool, "calibre_list_category_items");
  }
}

/** Why calibre_list_category_items refused a name_filter, and what to try in its terms. */
export function describeNameFilterRefused(error: InvalidPattern): string {
  return `The name_filter ${JSON.stringify(error.pattern)} was refused: ${error.reason}. Plain words match as they are (martin); put a backslash before a special character such as + ( . to match it as itself (c\\+\\+); use no repeated group that holds a quantifier or a |, and no backreferences.`;
}

/** What the model reads when a name_filter ran past the scanner's time limit. */
export function describeNameFilterTimeout(error: PatternTimeout): string {
  return `The name_filter ${JSON.stringify(error.pattern)} took longer than ${error.seconds} s over the Category's item names and was stopped. Use plain words, or a simpler regex with fewer .* parts.`;
}

/** A Category read answered HTTP 500: the shared text, then the likely cause, which only a restart clears. */
export function describeCategoryReadFailure(error: CategoryReadServerError): string {
  return `${describeContentServerError(error)} A known Calibre bug does this after a Library's first Saved search is added while Calibre is running: if that just happened, ask the user to restart Calibre.`;
}
