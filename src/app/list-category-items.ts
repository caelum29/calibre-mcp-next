// Use-case: one page of a Category's items with their Book counts (#182), each with the
// calibre_find_books query that lists its Books. The Category is named by lookup name or display name;
// an unknown one answers with the Library's Categories and their item counts. A name_filter (#451) is
// matched on every item of the Category, as Calibre has no name filter of its own. The Cursor carries
// the offset, bound to the Library, Category, sort and filter. Domain + ports only.
import { givenText, type InvalidCursor } from "../domain/kernel/cursor.js";
import type { ContentServerError } from "../domain/content-server/content-server-error.js";
import { err, ok, type Result } from "../domain/kernel/result.js";
import {
  browsableCategories,
  chooseCategory,
  markCategoryRead,
  type Category,
  type CategoryItemCount,
  type CategoryNotFound,
  type CategoryReadServerError,
  type CategorySort,
  type CategoryWithCount,
} from "../domain/library/category.js";
import {
  continueCategoryCursor,
  nextCategoryCursor,
  type CategoryItemsPosition,
} from "../domain/library/category-cursor.js";
import { browsedItemQuery } from "../domain/library/category-item.js";
import type { FoundCategoryItems, ListedCategoryItem } from "../domain/library/found-category-items.js";
import { inLibrary, type InLibrary } from "../domain/library/in-library.js";
import type { LibraryNotFound } from "../domain/library/library-choice.js";
import type { ContentServer } from "./ports/content-server.js";
import type { LibraryResolver } from "./ports/library-resolver.js";
import type { RegexScanner } from "./ports/matching.js";
import {
  compileSafeRegex,
  type InvalidPattern,
  type PatternTimeout,
  type SafeRegex,
} from "../domain/passages/safe-regex.js";

type ListCategoryItemsServer = Pick<ContentServer, "categories" | "categoryItems">;

/** The ports listCategoryItems runs over. */
export interface ListCategoryItemsPorts {
  server: ListCategoryItemsServer;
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
  | InLibrary<ContentServerError>
  | InLibrary<CategoryReadServerError>;

/** One page of the Category's items the request asks for. */
export async function listCategoryItems(
  ports: ListCategoryItemsPorts,
  request: ListCategoryItemsRequest,
): Promise<Result<FoundCategoryItems, ListCategoryItemsError>> {
  const cursor = request.cursor === undefined ? ok(undefined) : continueCategoryCursor(request.cursor, request);
  if (!cursor.ok) return cursor;
  const filter = nameFilterOf(request, cursor.value);
  if (!filter.ok) return filter;
  const server = markingCategoryReads(ports.server);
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
  const listed = await server.categories(libraryId);
  if (!listed.ok) return inLibrary(libraryId, listed);
  const categories = browsableCategories(listed.value);
  const requested = categoryNamed(request, cursor.value);
  const category = chooseCategory(categories, requested);
  if (!category) return categoryNotFound(server, libraryId, { requested, categories });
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
    ...(filter.value && { nameFilter: filter.value.pattern }),
  };
  const asked = { category, limit: request.limit };
  const page = filter.value
    ? await matchesAt({ ...ports, server }, start, { ...asked, filter: filter.value })
    : await pageAt(server, start, asked);
  return inLibrary(libraryId, page);
}

/** The server's Category reads, an HTTP 500 of theirs marked (#810); no other read is. */
function markingCategoryReads(server: ListCategoryItemsServer): ListCategoryItemsServer {
  return {
    categories: async (libraryId) => markCategoryRead(await server.categories(libraryId)),
    categoryItems: async (libraryId, category, page) =>
      markCategoryRead(await server.categoryItems(libraryId, category, page)),
  };
}

/** A name_filter as written, and the regex it compiles to. */
interface CompiledNameFilter {
  pattern: string;
  regex: SafeRegex;
}

/**
 * The call's name_filter, compiled, or none; with a cursor, the Cursor's, which the call may only
 * repeat. A refused pattern fails before any request.
 */
function nameFilterOf(
  request: ListCategoryItemsRequest,
  cursor: CategoryItemsPosition | undefined,
): Result<CompiledNameFilter | undefined, InvalidPattern> {
  const pattern = cursor ? cursor.nameFilter : givenText(request.nameFilter);
  if (pattern === undefined) return ok(undefined);
  const regex = compileSafeRegex(pattern);
  return regex.ok ? ok({ pattern, regex: regex.value }) : regex;
}

/** The Category the call names; with a cursor, a blank one counts as not given (#390), so the Cursor's goes on. */
function categoryNamed(request: ListCategoryItemsRequest, cursor: CategoryItemsPosition | undefined): string {
  return cursor && givenText(request.category) === undefined ? cursor.category : request.category;
}

/** The page of `limit` items from the position on, each with its query; limit 0 gives only the total. */
async function pageAt(
  server: ListCategoryItemsServer,
  start: CategoryItemsPosition,
  { category, limit }: { category: Category; limit: number },
): Promise<Result<FoundCategoryItems, ContentServerError>> {
  const { libraryId, sort, offset } = start;
  const page = await server.categoryItems(libraryId, category.key, { sort, offset, limit });
  if (!page.ok) return page;
  const { total, topLevelOnly } = page.value;
  const items = page.value.items.map((item) => withQuery(category, item));
  const nextCursor = nextCategoryCursor(start, items.length, total);
  return ok({ libraryId, category, sort, total, offset, items, topLevelOnly, nextCursor });
}

const withQuery = (category: Category, item: CategoryItemCount): ListedCategoryItem => ({
  ...item,
  query: browsedItemQuery(category.key, item.name),
});

/**
 * The page of `limit` items matching the filter, from the position on, in the call's sort. Every item
 * of the Category is read, as Calibre filters none by name: a count, then one request for all of them,
 * since `/ajax/category` caps no `num` (Calibre's get_pagination, probed live 2026-12-10).
 */
async function matchesAt(
  { server, scanner }: ListCategoryItemsPorts,
  start: CategoryItemsPosition,
  { category, limit, filter }: { category: Category; limit: number; filter: CompiledNameFilter },
): Promise<Result<FoundCategoryItems, ContentServerError | PatternTimeout>> {
  const { libraryId, sort, offset } = start;
  const counted = await server.categoryItems(libraryId, category.key, { sort, offset: 0, limit: 0 });
  if (!counted.ok) return counted;
  const all =
    counted.value.total === 0
      ? counted
      : await server.categoryItems(libraryId, category.key, { sort, offset: 0, limit: counted.value.total });
  if (!all.ok) return all;
  const { items: listed, total: categoryTotal, topLevelOnly } = all.value;
  const hits = scanner.matchingIndexes(
    filter.regex,
    listed.map((item) => item.name),
  );
  // the scanner knows only the compiled source; the caller reads the filter as written
  if (!hits.ok) return err({ ...hits.error, pattern: filter.pattern });
  const matches = hits.value.flatMap((index) => listed[index] ?? []);
  const items = matches.slice(offset, offset + limit).map((item) => withQuery(category, item));
  const total = matches.length;
  const nextCursor = nextCategoryCursor(start, items.length, total);
  const nameFilter = { pattern: filter.pattern, categoryTotal };
  return ok({ libraryId, category, sort, total, offset, items, topLevelOnly, nameFilter, nextCursor });
}

/**
 * The call named no Category of the Library: the answer lists them with their item counts, one
 * count-only request each, as `/ajax/categories` gives no counts.
 */
async function categoryNotFound(
  server: ListCategoryItemsServer,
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
