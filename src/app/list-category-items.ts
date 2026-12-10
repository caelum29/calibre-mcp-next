// Use-case: one page of a Category's items with their Book counts (#182), each with the
// calibre_find_books query that lists its Books. The Category is named by lookup name or display name;
// an unknown one answers with the Library's Categories and their item counts. The Cursor carries the
// offset, bound to the Library, Category and sort. Domain + ports only.
import { givenText, type InvalidCursor } from "../domain/kernel/cursor.js";
import type { ContentServerError } from "../domain/content-server/content-server-error.js";
import { err, ok, type Result } from "../domain/kernel/result.js";
import {
  browsableCategories,
  chooseCategory,
  type Category,
  type CategoryNotFound,
  type CategorySort,
  type CategoryWithCount,
} from "../domain/library/category.js";
import {
  continueCategoryCursor,
  nextCategoryCursor,
  type CategoryItemsPosition,
} from "../domain/library/category-cursor.js";
import { browsedItemQuery } from "../domain/library/category-item.js";
import type { FoundCategoryItems } from "../domain/library/found-category-items.js";
import { inLibrary, type InLibrary } from "../domain/library/in-library.js";
import type { LibraryNotFound } from "../domain/library/library-choice.js";
import type { ContentServer } from "./ports/content-server.js";
import type { LibraryResolver } from "./ports/library-resolver.js";
import type { RegexScanner } from "./ports/matching.js";
import type { InvalidPattern, PatternTimeout } from "../domain/passages/safe-regex.js";

/** The ports listCategoryItems runs over. */
export interface ListCategoryItemsPorts {
  server: ContentServer;
  libraries: LibraryResolver;
  scanner: RegexScanner;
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
  /** A case-insensitive regex the items' names must match; blank = not given, omitted = the cursor's. */
  nameFilter?: string | undefined;
}

/** Every way one call can fail. */
export type ListCategoryItemsError =
  | ContentServerError
  | LibraryNotFound
  | InvalidCursor<"other_search">
  | CategoryNotFound
  | InvalidPattern
  | PatternTimeout
  | InLibrary<ContentServerError>;

/** One page of the Category's items the request asks for. */
export async function listCategoryItems(
  ports: ListCategoryItemsPorts,
  request: ListCategoryItemsRequest,
): Promise<Result<FoundCategoryItems, ListCategoryItemsError>> {
  const cursor = request.cursor === undefined ? ok(undefined) : continueCategoryCursor(request.cursor, request);
  if (!cursor.ok) return cursor;
  const library = await ports.libraries.resolve({
    requested: request.library,
    boundLibraryId: cursor.value?.libraryId,
    purpose: "read",
  });
  // The LibraryResolver answers in its own terms; a Cursor bound elsewhere is another search here.
  if (!library.ok) {
    return library.error.code === "bound_to_other_library"
      ? err({ code: "invalid_cursor", reason: "other_search" })
      : err(library.error);
  }
  const libraryId = library.value;
  const listed = await ports.server.categories(libraryId);
  if (!listed.ok) return inLibrary(libraryId, listed);
  const categories = browsableCategories(listed.value);
  const requested = categoryNamed(request, cursor.value);
  const category = chooseCategory(categories, requested);
  if (!category) return categoryNotFound(ports.server, libraryId, { requested, categories });
  // Stays here, not in the Cursor module: only the Library's Category list resolves a name, and it
  // compares lookup names, so `Shelf` continues a `#shelf` list.
  if (cursor.value && cursor.value.category !== category.key) {
    return err({ code: "invalid_cursor", reason: "other_search" });
  }
  const start: CategoryItemsPosition = cursor.value ?? {
    libraryId,
    category: category.key,
    sort: request.sort ?? "name",
    offset: 0,
  };
  return inLibrary(libraryId, await pageAt(ports.server, start, { category, limit: request.limit }));
}

/** The Category the call names; with a cursor, a blank one counts as not given (#390), so the Cursor's goes on. */
function categoryNamed(request: ListCategoryItemsRequest, cursor: CategoryItemsPosition | undefined): string {
  return cursor && givenText(request.category) === undefined ? cursor.category : request.category;
}

/** The page of `limit` items from the position on, each with its query; limit 0 gives only the total. */
async function pageAt(
  server: ContentServer,
  start: CategoryItemsPosition,
  { category, limit }: { category: Category; limit: number },
): Promise<Result<FoundCategoryItems, ContentServerError>> {
  const { libraryId, sort, offset } = start;
  const page = await server.categoryItems(libraryId, category.key, { sort, offset, limit });
  if (!page.ok) return page;
  const { total, topLevelOnly } = page.value;
  const items = page.value.items.map((item) => ({ ...item, query: browsedItemQuery(category.key, item.name) }));
  const nextCursor = nextCategoryCursor(start, items.length, total);
  return ok({ libraryId, category, sort, total, offset, items, topLevelOnly, nextCursor });
}

/**
 * The call named no Category of the Library: the answer lists them with their item counts, one
 * count-only request each, as `/ajax/categories` gives no counts.
 */
async function categoryNotFound(
  server: ContentServer,
  libraryId: string,
  { requested, categories }: { requested: string; categories: readonly Category[] },
): Promise<Result<never, ListCategoryItemsError>> {
  const counts = await Promise.all(
    categories.map(async (category): Promise<Result<CategoryWithCount, ContentServerError>> => {
      const count = await server.categoryItems(libraryId, category.key, { sort: "name", offset: 0, limit: 0 });
      return count.ok ? ok({ ...category, items: count.value.total }) : count;
    }),
  );
  const counted: CategoryWithCount[] = [];
  for (const count of counts) {
    if (!count.ok) return inLibrary(libraryId, count);
    counted.push(count.value);
  }
  return err({ code: "category_not_found", requested, libraryId, categories: counted });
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
