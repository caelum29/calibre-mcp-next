// The Cursor of calibre_list_category_items (GLOSSARY: Cursor, #182): an opaque token for the next page
// of one Category, bound to its Library, Category and sort, so it pages that list and nothing else.
// Unsigned by choice: a forged offset only pages the same list, which the caller could ask for anyway.
// The token format is the kernel's (#389).
import { decodeCursor, encodeCursor, isCount, type InvalidCursor } from "../kernel/cursor.js";
import type { JsonObject } from "../kernel/json.js";
import { CATEGORY_SORTS, type CategorySort } from "./category.js";

/** Where the next page of one Category starts, and which list it belongs to. */
export interface CategoryItemsPosition {
  libraryId: string;
  /** The Category's lookup name. */
  category: string;
  sort: CategorySort;
  offset: number;
}

const KIND = "calibre_list_category_items";

/** The token for `position`. */
export function encodeCategoryCursor(position: CategoryItemsPosition): string {
  const { libraryId: l, category: c, sort: s, offset: o } = position;
  return encodeCursor(KIND, { l, c, s, o });
}

/** The position a token names, or why it was refused. */
export function decodeCategoryCursor(token: string): CategoryItemsPosition | InvalidCursor {
  const fields = decodeCursor(token, KIND);
  if (!fields.ok) return fields.error;
  return positionOf(fields.value) ?? { code: "invalid_cursor", reason: "unreadable" };
}

const isSort = (value: unknown): value is CategorySort => CATEGORY_SORTS.some((sort) => sort === value);

function positionOf({ l, c, s, o }: JsonObject): CategoryItemsPosition | undefined {
  if (typeof l !== "string" || typeof c !== "string" || !isSort(s) || !isCount(o)) return undefined;
  return { libraryId: l, category: c, sort: s, offset: o };
}
