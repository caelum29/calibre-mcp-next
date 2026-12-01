// The CategoryItems port over the Content Server (ADR-0039): one exact search of the item, then one
// Book summaries read of the first Book that carries it, whose value gives the Library spelling. No
// cache, no Selection: a use-case looks in its own Books first (ADR-0019). Domain + ports only.
import type { ContentServer } from "./ports/content-server.js";
import type { CategoryItems } from "./ports/category-items.js";

/** The ports the lookup composes. */
export interface CategoryItemsPorts {
  server: ContentServer;
}

/** A {@link CategoryItems} over the given ports. */
export function createCategoryItems(ports: CategoryItemsPorts): CategoryItems {
  return {
    lookup: () => Promise.reject(new Error(`not implemented: lookup over ${typeof ports.server}`)),
  };
}
