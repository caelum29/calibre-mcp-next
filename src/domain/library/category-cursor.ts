// The Cursor of calibre_list_category_items (GLOSSARY: Cursor, #182): an opaque token for the next page
// of one Category, bound to its Library, Category and sort, so it pages that list and nothing else. Not
// signed: a forged offset only pages the same list, which the caller could ask for anyway. Pure.
import type { CategorySort } from "./category.js";

/** Where the next page of one Category starts, and which list it belongs to. */
export interface CategoryItemsPosition {
  libraryId: string;
  /** The Category's lookup name. */
  category: string;
  sort: CategorySort;
  offset: number;
}

/** The token for `position`. */
export function encodeCategoryCursor(position: CategoryItemsPosition): string {
  throw new Error(`not implemented: encodeCategoryCursor ${position.category}`);
}

/** The position a token names, or undefined for anything this server did not issue. */
export function decodeCategoryCursor(token: string): CategoryItemsPosition | undefined {
  throw new Error(`not implemented: decodeCategoryCursor ${token}`);
}
