// The names of a Library's Saved searches and Virtual libraries (#498, ADR-0044), read without write
// access on any Calibre version: Virtual libraries from the `/interface-data/init` document, Saved
// searches from their Category. Each kind that cannot be read is `unknown` on its own. The shared
// reads in adapter-reads.ts take it too, to explain a refused expression.
import type { ContentServerError } from "../../domain/content-server/content-server-error.js";
import type { JsonObject } from "../../domain/kernel/json.js";
import type { Result } from "../../domain/kernel/result.js";
import type { NamedSearches } from "../../domain/library/named-searches.js";
import { categoriesTarget, categoryTarget, parseCategories, parseCategoryPage } from "./category-json.js";

/** Calibre's lookup name of the Category that lists the Saved searches. */
const SAVED_SEARCHES = "search";

/** Saved searches asked for at a time. */
const PAGE = 50;

const isRecord = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A GET's JSON, or why it has none. */
type Read = (target: string) => Promise<Result<{ json: unknown }, ContentServerError>>;

/** The names read by `getJson`, the Virtual libraries from the document `initDocument` gives. */
export function namedSearchesOver(getJson: Read, initDocument: Read): (libraryId: string) => Promise<NamedSearches> {
  /** Calibre has no such Category for a Library without a Saved search: asking for its page would be a 404. */
  async function savedSearches(libraryId: string): Promise<string[] | "unknown"> {
    const res = await getJson(categoriesTarget(libraryId));
    const categories = res.ok ? parseCategories(res.value.json) : undefined;
    if (!categories) return "unknown";
    return categories.some(({ key }) => key === SAVED_SEARCHES) ? categoryNames(libraryId) : [];
  }

  async function categoryNames(libraryId: string): Promise<string[] | "unknown"> {
    const names: string[] = [];
    for (;;) {
      const target = categoryTarget(libraryId, SAVED_SEARCHES, { sort: "name", offset: names.length, limit: PAGE });
      const res = await getJson(target);
      const page = res.ok ? parseCategoryPage(res.value.json) : undefined;
      // A hierarchy lists only its top level, so the rest of the names stay out of sight.
      if (!page || page.topLevelOnly) return "unknown";
      names.push(...page.items.map(({ name }) => name));
      if (names.length >= page.total) return names;
      if (page.items.length === 0) return "unknown";
    }
  }

  async function virtualLibraries(libraryId: string): Promise<string[] | "unknown"> {
    const res = await initDocument(libraryId);
    const byName = res.ok && isRecord(res.value.json) ? res.value.json["virtual_libraries"] : undefined;
    return isRecord(byName) ? Object.keys(byName) : "unknown";
  }

  return async (libraryId) => {
    const [saved, virtual] = await Promise.all([savedSearches(libraryId), virtualLibraries(libraryId)]);
    return { savedSearches: saved, virtualLibraries: virtual };
  };
}
