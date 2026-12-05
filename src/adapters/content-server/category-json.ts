// Category browsing over `/ajax/categories` and `/ajax/category` (#182): the targets and what each
// answer means. Shapes as #177 recorded them on Calibre 9.20 (docs/test-library.md); a user Category
// and a hierarchy from `srv/ajax.py` (v9.20.0). Calibre names a Category in a url by its lookup name
// in UTF-8 hex.
import type {
  Category,
  CategoryItemCount,
  CategoryItemsPage,
  CategoryPageRequest,
} from "../../domain/library/category.js";
import type { JsonObject } from "../../domain/kernel/json.js";

/** Calibre's `sort` and `sort_order` for each sort: `popularity` is its name for most Books first. */
const CALIBRE_SORT: Readonly<Record<CategoryPageRequest["sort"], string>> = {
  name: "sort=name&sort_order=asc",
  count: "sort=popularity&sort_order=desc",
  rating: "sort=rating&sort_order=desc",
};

const hexOf = (text: string): string =>
  [...new TextEncoder().encode(text)].map((byte) => byte.toString(16).padStart(2, "0")).join("");

/** The text a hex string spells in UTF-8; undefined when it is not hex of UTF-8. */
function textOfHex(hex: string): string | undefined {
  if (hex === "" || !/^(?:[0-9a-f]{2})+$/i.test(hex)) return undefined;
  const bytes = Uint8Array.from(hex.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16));
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return undefined;
  }
}

/** The GET of a Library's Categories. */
export const categoriesTarget = (libraryId: string): string => `/ajax/categories/${encodeURIComponent(libraryId)}`;

/**
 * The GET of one page of a Category. Count-only asks `num=0` alone, as the recordings do; a zero
 * offset is left out, as Calibre's own client does.
 */
export function categoryTarget(libraryId: string, category: string, page: CategoryPageRequest): string {
  const base = `/ajax/category/${hexOf(category)}/${encodeURIComponent(libraryId)}`;
  if (page.limit === 0) return `${base}?num=0`;
  const offset = page.offset > 0 ? `&offset=${page.offset}` : "";
  return `${base}?num=${page.limit}${offset}&${CALIBRE_SORT[page.sort]}`;
}

const isRecord = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isCount = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0;

/** `/ajax/category/<hex>/<library>` in a url: the hex group. */
const CATEGORY_URL = /^\/ajax\/category\/([^/]+)\/[^/]+$/;

/**
 * The Categories `/ajax/categories` lists, by the lookup name its url holds; undefined for any other
 * shape. Calibre's own `All books` and `Newest` (`is_category: false`) are not Categories.
 */
export function parseCategories(json: unknown): Category[] | undefined {
  if (!Array.isArray(json)) return undefined;
  const categories: Category[] = [];
  for (const entry of json) {
    if (!isRecord(entry)) return undefined;
    const { name, url, is_category: isCategory } = entry;
    const hex = typeof url === "string" ? CATEGORY_URL.exec(url)?.[1] : undefined;
    const key = hex === undefined ? undefined : textOfHex(hex);
    if (typeof name !== "string" || key === undefined) return undefined;
    if (isCategory !== false) categories.push({ key, name });
  }
  return categories;
}

/** One page of `/ajax/category`; undefined for any other shape. Sub-categories mean a hierarchy. */
export function parseCategoryPage(json: unknown): CategoryItemsPage | undefined {
  if (!isRecord(json)) return undefined;
  const { total_num: total, items, subcategories } = json;
  if (!isCount(total) || !Array.isArray(items)) return undefined;
  const parsed: CategoryItemCount[] = [];
  for (const item of items) {
    if (!isRecord(item) || typeof item["name"] !== "string" || !isCount(item["count"])) return undefined;
    parsed.push({ name: item["name"], count: item["count"] });
  }
  return { total, items: parsed, topLevelOnly: Array.isArray(subcategories) && subcategories.length > 0 };
}
