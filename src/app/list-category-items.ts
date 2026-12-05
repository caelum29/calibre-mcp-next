// Use-case: one page of a Category's items with their Book counts (#182), each with the
// calibre_find_books query that lists its Books. The Category is named by lookup name or display name;
// an unknown one answers with the Library's Categories and their item counts. The Cursor carries the
// offset, bound to the Library, Category and sort. Domain + ports only.
import type { InvalidCursor } from "../domain/book/found-books.js";
import type { ContentServerError } from "../domain/content-server/content-server-error.js";
import type { Result } from "../domain/kernel/result.js";
import type { CategoryNotFound, CategorySort } from "../domain/library/category.js";
import type { FoundCategoryItems } from "../domain/library/found-category-items.js";
import type { InLibrary } from "../domain/library/in-library.js";
import type { LibraryNotFound } from "../domain/library/library-choice.js";
import type { ContentServer } from "./ports/content-server.js";
import type { LibraryResolver } from "./ports/library-resolver.js";

/** The ports listCategoryItems runs over. */
export interface ListCategoryItemsPorts {
  server: ContentServer;
  libraries: LibraryResolver;
}

/** What one call asks for. */
export interface ListCategoryItemsRequest {
  /** Library ID or display name; omitted = the cursor's Library, else the default one. */
  library?: string | undefined;
  /** The Category by lookup name (`tags`, `#shelf`) or display name (`Shelf`), in any case. */
  category: string;
  /** Omitted = the cursor's sort, else A to Z. */
  sort?: CategorySort | undefined;
  /** Items per page; 0 asks only for the number of items. */
  limit: number;
  cursor?: string | undefined;
}

/** Every way one call can fail. */
export type ListCategoryItemsError =
  | ContentServerError
  | LibraryNotFound
  | InvalidCursor
  | CategoryNotFound
  | InLibrary<ContentServerError>;

/** One page of the Category's items the request asks for. */
export function listCategoryItems(
  ports: ListCategoryItemsPorts,
  request: ListCategoryItemsRequest,
): Promise<Result<FoundCategoryItems, ListCategoryItemsError>> {
  return Promise.reject(new Error(`not implemented: listCategoryItems ${request.category} over ${typeof ports}`));
}

/** listCategoryItems bound to its ports: what the tool injects (ADR-0021). */
export type ListCategoryItems = (
  request: ListCategoryItemsRequest,
) => Promise<Result<FoundCategoryItems, ListCategoryItemsError>>;

/** Binds listCategoryItems to its ports; the Slice module calls it through provideOverPorts. */
export const createListCategoryItems =
  (ports: ListCategoryItemsPorts): ListCategoryItems =>
  (request) =>
    listCategoryItems(ports, request);

/** DI token for {@link ListCategoryItems}. */
export const LIST_CATEGORY_ITEMS = Symbol("ListCategoryItems");
