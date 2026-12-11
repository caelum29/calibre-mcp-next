// The CategoryItems port over the Content Server (ADR-0039): one exact search of the item, then one
// Book summaries read of the first Book that carries it, whose value gives the Library spelling. No
// cache, no Selection: a use-case looks in its own Books first (ADR-0019). Domain + ports only.
import { ok } from "../domain/kernel/result.js";
import { categoryItemQuery, itemNamesOf } from "../domain/library/category-item.js";
import { sameItemName } from "../domain/write/field-values.js";
import type { ContentServer } from "./ports/content-server.js";
import type { CategoryItems } from "./ports/category-items.js";

type CategoryItemsServer = Pick<ContentServer, "bookSummaries" | "search">;

/** The ports the lookup composes. */
export interface CategoryItemsPorts {
  server: CategoryItemsServer;
}

/** A {@link CategoryItems} over the given ports. */
export function createCategoryItems({ server }: CategoryItemsPorts): CategoryItems {
  return {
    async lookup(libraryId, { field, name }, { ids = 0 } = {}) {
      // Calibre's total does not depend on the limit, so one search gives the count and the first ids.
      const page = await server.search(libraryId, categoryItemQuery(field, name), {
        offset: 0,
        limit: Math.max(1, ids),
      });
      if (!page.ok) return page;
      const { total: bookCount, bookIds } = page.value;
      const firstIds = bookIds.slice(0, ids);
      const first = bookIds[0];
      if (first === undefined) return ok({ spelling: undefined, bookCount, firstIds });
      const read = await server.bookSummaries(libraryId, [first]);
      if (!read.ok) return read;
      // A Book gone since the search spells nothing.
      const spelling = read.value[0] && itemNamesOf(read.value[0], field).find((own) => sameItemName(own, name));
      return ok({ spelling, bookCount, firstIds });
    },
  };
}
