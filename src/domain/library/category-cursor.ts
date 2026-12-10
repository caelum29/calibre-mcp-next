// The Cursor of calibre_list_category_items (GLOSSARY: Cursor, #182): an opaque token for the next page
// of one Category, bound to its Library, Category, sort and name_filter (#451), so it pages that list
// and nothing else.
// Unsigned by choice: a forged offset only pages the same list, which the caller could ask for anyway.
// The token format is the kernel's (#389); whether a call continues the list, and the next page's
// token, are decided here (#390), except the Category, which only the Library's Category list resolves.
import {
  continuePosition,
  decodePosition,
  differs,
  encodeCursor,
  givenText,
  isCount,
  nextOffset,
  type InvalidCursor,
} from "../kernel/cursor.js";
import type { JsonObject } from "../kernel/json.js";
import type { Result } from "../kernel/result.js";
import { CATEGORY_SORTS, type CategorySort } from "./category.js";

/** Where the next page of one Category starts, and which list it belongs to. */
export interface CategoryItemsPosition {
  libraryId: string;
  /** The Category's lookup name. */
  category: string;
  sort: CategorySort;
  offset: number;
  /** The name_filter as the call wrote it; absent for a list without one. */
  nameFilter?: string;
}

/** The token for `position`. */
export function encodeCategoryCursor(position: CategoryItemsPosition): string {
  const { libraryId: l, category: c, sort: s, offset: o, nameFilter: f } = position;
  // a list without a filter keeps the token it had before #451
  return encodeCursor("calibre_list_category_items", f === undefined ? { l, c, s, o } : { l, c, s, o, f });
}

/** The position a token names, or why it was refused. */
export function decodeCategoryCursor(token: string): CategoryItemsPosition | InvalidCursor {
  return decodePosition(token, "calibre_list_category_items", positionOf);
}

/** What a call repeats of the list its Cursor continues, beside the Category; omitted = the Cursor's. */
export interface CategoryRepeated {
  sort?: CategorySort | undefined;
  nameFilter?: string | undefined;
}

/** The position a token names, unless it was refused or the call repeats another sort. */
export function continueCategoryCursor(
  token: string,
  repeated: CategoryRepeated,
): Result<CategoryItemsPosition, InvalidCursor<"other_search">> {
  // A page in another order, or of other matches, would repeat or skip items of the list the Cursor
  // continues. The filter compares as written; a blank one counts as not given (#390).
  const repeatsOther = (position: CategoryItemsPosition) =>
    differs(repeated.sort, position.sort) || differs(givenText(repeated.nameFilter), position.nameFilter);
  return continuePosition(decodeCategoryCursor(token), repeatsOther, "other_search");
}

/** The token for the page after `shown` items from `position`, or null after the last page. */
export function nextCategoryCursor(position: CategoryItemsPosition, shown: number, total: number): string | null {
  const offset = nextOffset(position.offset, shown, total);
  return offset === null ? null : encodeCategoryCursor({ ...position, offset });
}

const isSort = (value: unknown): value is CategorySort => CATEGORY_SORTS.some((sort) => sort === value);

function positionOf({ l, c, s, o, f }: JsonObject): CategoryItemsPosition | undefined {
  if (typeof l !== "string" || typeof c !== "string" || !isSort(s) || !isCount(o)) return undefined;
  const position = { libraryId: l, category: c, sort: s, offset: o };
  if (f === undefined) return position;
  return typeof f === "string" ? { ...position, nameFilter: f } : undefined;
}
