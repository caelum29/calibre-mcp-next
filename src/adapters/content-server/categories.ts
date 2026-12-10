// The Categories capability of the ContentServer port (ADR-0046): a Library's Categories and a page
// of one Category's items, targeted and read by category-json.ts.
import type { ContentServer } from "../../app/ports/content-server.js";
import { ok } from "../../domain/kernel/result.js";
import type { AdapterReads } from "./adapter-reads.js";
import { categoriesTarget, categoryTarget, parseCategories, parseCategoryPage } from "./category-json.js";

/** The port's Categories calls, read with `reads`. */
export function categoriesOver(reads: AdapterReads): Pick<ContentServer, "categories" | "categoryItems"> {
  const { getJson, unreadable } = reads;
  return {
    async categories(libraryId) {
      const res = await getJson(categoriesTarget(libraryId));
      if (!res.ok) return res;
      const parsed = parseCategories(res.value.json);
      return parsed ? ok(parsed) : unreadable();
    },
    async categoryItems(libraryId, category, page) {
      const res = await getJson(categoryTarget(libraryId, category, page));
      if (!res.ok) return res;
      const parsed = parseCategoryPage(res.value.json);
      return parsed ? ok(parsed) : unreadable();
    },
  };
}
