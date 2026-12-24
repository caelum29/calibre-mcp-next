// Categories (GLOSSARY: Category) as calibre_list_category_items browses them (#182): which Category a
// call names, by lookup name or display name in any case, and the Categories a Library has. Calibre's
// `/ajax/categories` leaves `formats` out though `/ajax/category` answers it, so it is added here. A Category read's HTTP 500
// is marked here too (#810). Pure.
import type { ContentServerError } from "../content-server/content-server-error.js";
import { err, type Result } from "../kernel/result.js";

/** One Category: its lookup name, which Calibre and a search use (`tags`, `#shelf`), and its display name. */
export interface Category {
  key: string;
  name: string;
}

/** How a page of Category items is ordered: A to Z, most Books first, or best average rating first. */
export const CATEGORY_SORTS = ["name", "count", "rating"] as const;

/** One of {@link CATEGORY_SORTS}. */
export type CategorySort = (typeof CATEGORY_SORTS)[number];

/** What one page of a Category asks Calibre for; `limit` 0 asks only for the number of items. */
export interface CategoryPageRequest {
  sort: CategorySort;
  offset: number;
  limit: number;
}

/** One Category item as Calibre lists it: its name and how many Books carry it. */
export interface CategoryItemCount {
  name: string;
  count: number;
}

/** One page of a Category's items, and how many it has in all. */
export interface CategoryItemsPage {
  total: number;
  items: CategoryItemCount[];
  /**
   * Calibre showed the Category as a hierarchy: it lists only the items without a `.` in their name,
   * and `total` counts only those; the dotted ones sit under sub-categories.
   */
  topLevelOnly: boolean;
}

/** A Category with the number of its items, as an unknown Category's answer lists them. */
export interface CategoryWithCount extends Category {
  items: number;
}

/** The call names no Category of the Library; the answer lists the ones it has. */
export interface CategoryNotFound {
  code: "category_not_found";
  requested: string;
  libraryId: string;
  categories: CategoryWithCount[];
}

/** The Category Calibre's list leaves out though `/ajax/category` answers it (#177 recording). */
const FORMATS: Category = { key: "formats", name: "Formats" };

/** The Categories a call can browse: the ones Calibre lists, and `formats`, which it leaves out. */
export function browsableCategories(listed: readonly Category[]): Category[] {
  return listed.some((category) => category.key === FORMATS.key) ? [...listed] : [...listed, FORMATS];
}

/**
 * The Category `requested` names, by lookup name or display name in any case; undefined for none. A
 * lookup name wins over another Category's display name that spells the same.
 */
export function chooseCategory(categories: readonly Category[], requested: string): Category | undefined {
  const wanted = requested.trim().toLowerCase();
  return (
    categories.find((category) => category.key.toLowerCase() === wanted) ??
    categories.find((category) => category.name.toLowerCase() === wanted)
  );
}

/** A Category read Calibre answered with HTTP 500, which a Calibre bug does until a restart (#810). */
export type CategoryReadServerError = Extract<ContentServerError, { code: "server_error"; retryable: true }> & {
  categoryRead: true;
};

/** `result` of a Category read, its HTTP 500 marked so the tool can name the likely cause. */
export function markCategoryRead<T>(result: Result<T, ContentServerError>): Result<T, ContentServerError> {
  if (result.ok || result.error.code !== "server_error" || result.error.status !== 500) return result;
  return result.error.retryable ? err({ ...result.error, categoryRead: true }) : result;
}
