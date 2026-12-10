// One page of a Category's items, as calibre_list_category_items reports it (#182), each with the
// calibre_find_books query that lists its Books. Pure: app/list-category-items.ts gathers the facts.
import type { Category, CategoryItemCount, CategorySort } from "./category.js";

/** One Category item, its Book count and the query that finds exactly those Books; null when none can. */
export interface ListedCategoryItem extends CategoryItemCount {
  query: string | null;
}

/** The name_filter a page's items were matched with, and how many items the Category has in all. */
export interface NameFiltered {
  pattern: string;
  categoryTotal: number;
}

/** One page of a Category's items, with what was listed and how to go on. */
export interface FoundCategoryItems {
  libraryId: string;
  category: Category;
  sort: CategorySort;
  /** How many items the Category has in all, or match the filter; for a hierarchy, only its top-level ones. */
  total: number;
  /** Absent when the call gave no name_filter. */
  nameFilter?: NameFiltered;
  /** Position of this page's first item, from 0. */
  offset: number;
  /** Empty for a call that asked only for the number of items. */
  items: ListedCategoryItem[];
  /** Calibre listed only the top-level items of a hierarchy (see CategoryItemsPage). */
  topLevelOnly: boolean;
  /** Continues the same list at the next page; null on the last page. */
  nextCursor: string | null;
}
