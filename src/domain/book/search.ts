// A Calibre metadata search as the Content Server answers it (`/ajax/search`): pure data.

/** One page of a search: the ids on the page, in Calibre's order, and how many Books match in all. */
export interface SearchPage {
  total: number;
  bookIds: number[];
}

/** The shortcuts a Sort may be (#179): Calibre's default order by title, and newest added first. */
export const BOOK_SORTS = ["title", "newest"] as const;

/**
 * A Sort (GLOSSARY) in its parsed form (sort.ts, #392): a shortcut, or Calibre lookup names joined
 * by commas, each with a leading `-` when descending (`-pubdate`, `series,-rating`).
 */
export type BookSort = string;

/** Calibre's default order: what a search without a sort, and a Cursor from before #179, list in. */
export const DEFAULT_BOOK_SORT: BookSort = BOOK_SORTS[0];

/**
 * The limit of a search that has no cap. Calibre puts no upper limit on `num` (srv/ajax.py), so one
 * request answers every hit and no search is read page by page (#837).
 */
export const EVERY_HIT = Number.MAX_SAFE_INTEGER;

/** Which page of a search to fetch: skip `offset` matches, return at most `limit` ids. */
export interface PageRequest {
  offset: number;
  limit: number;
  /** Omitted = `title`, Calibre's default order. */
  sort?: BookSort;
}
