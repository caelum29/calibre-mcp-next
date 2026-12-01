// The CategoryItems port: a port over the Content Server, implemented in app/category-items.ts and
// bound in CalibreCoreModule (ADR-0019, ADR-0039), so both update tools and the Category item tools
// find an item's Library spelling the same way. Its file takes the port's name, like library-resolver.ts.
import type { ContentServerError } from "../../domain/content-server/content-server-error.js";
import type { Result } from "../../domain/kernel/result.js";
import type { CategoryField } from "../../domain/library/category-item.js";

/** One Category item as the Library holds it: its spelling, how many Books carry it, the first of them. */
export interface CategoryItemLookup {
  /** The name as the Library spells it; undefined when no Book carries the item. */
  spelling: string | undefined;
  /** How many Books of the Library carry the item. */
  bookCount: number;
  /** The ids of the first Books that carry it, in Calibre's default order, as many as asked for. */
  firstIds: number[];
}

/** How many of the first ids a lookup returns; none by default. */
export interface CategoryItemLookupOptions {
  ids?: number | undefined;
}

/** One Category item of a Library by its name in any case (ADR-0039); it knows no Selection. */
export interface CategoryItems {
  lookup(
    libraryId: string,
    field: CategoryField,
    name: string,
    options?: CategoryItemLookupOptions,
  ): Promise<Result<CategoryItemLookup, ContentServerError>>;
}

/** DI token for {@link CategoryItems}. */
export const CATEGORY_ITEMS = Symbol("CategoryItems");
