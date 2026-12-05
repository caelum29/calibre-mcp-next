// A Calibre metadata search as the Content Server answers it (`/ajax/search`): pure data.

/** One page of a search: the ids on the page, in Calibre's order, and how many Books match in all. */
export interface SearchPage {
  total: number;
  bookIds: number[];
}

/** The orders a Book search can list in: Calibre's default by title, or newest added first (#179). */
export const BOOK_SORTS = ["title", "newest"] as const;
export type BookSort = (typeof BOOK_SORTS)[number];

/** Calibre's default order: what a search without a sort, and a Cursor from before #179, list in. */
export const DEFAULT_BOOK_SORT: BookSort = "title";

/** Which page of a search to fetch: skip `offset` matches, return at most `limit` ids. */
export interface PageRequest {
  offset: number;
  limit: number;
  /** Omitted = `title`, Calibre's default order. */
  sort?: BookSort;
}
