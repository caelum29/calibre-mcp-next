// A Calibre metadata search as the Content Server answers it (`/ajax/search`): pure data.

/** One page of a search: the ids on the page, in Calibre's order, and how many Books match in all. */
export interface SearchPage {
  total: number;
  bookIds: number[];
}

/** Which page of a search to fetch: skip `offset` matches, return at most `limit` ids. */
export interface PageRequest {
  offset: number;
  limit: number;
}
