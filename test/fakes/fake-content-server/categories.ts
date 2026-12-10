// The Categories part of FakeContentServer: the Categories of a Library and their items with Book counts (ADR-0046).
import type { ContentServerError } from "../../../src/domain/content-server/content-server-error.js";
import type { Category, CategoryItemsPage, CategoryPageRequest } from "../../../src/domain/library/category.js";
import { err, ok, type Result } from "../../../src/domain/kernel/result.js";
import { NotesPart, type NotesOptions } from "./notes.js";
import { mapOf } from "./state.js";

/** One Category as the fake holds it: its items A to Z, each with its Book count and average rating. */
export interface FakeCategory extends Category {
  items: { name: string; count: number; rating?: number }[];
  /** False for a Category Calibre answers but does not list (`formats`). */
  listed?: boolean;
  /** Calibre shows it as a hierarchy and lists only its top-level items. */
  topLevelOnly?: boolean;
}

/** The options of the Categories part. */
export interface CategoriesOptions extends NotesOptions {
  /**
   * The Categories per Library ID (#182), in the order Calibre lists them, A to Z by display name. A
   * Category with `listed: false` answers `categoryItems` but is not in `categories`, as Calibre does
   * for `formats`.
   */
  categories?: Record<string, FakeCategory[]>;
}

/**
 * The items in Calibre's order for `sort`. Calibre sorts stably, from its own order of most Books first
 * then A to Z (the #177 recordings), so ties of count keep A to Z and ties of rating keep most Books first.
 */
function sortedItems(items: FakeCategory["items"], sort: CategoryPageRequest["sort"]): FakeCategory["items"] {
  if (sort === "name") return items;
  const byCount = items.toSorted((a, b) => b.count - a.count);
  return sort === "count" ? byCount : byCount.toSorted((a, b) => (b.rating ?? 0) - (a.rating ?? 0));
}

/** `categories` and `categoryItems`. */
export class CategoriesPart extends NotesPart {
  readonly #categories: Map<string, FakeCategory[]>;
  #categoriesFailure: ContentServerError | undefined;
  readonly #categoryItemsFailures = new Map<string, ContentServerError>();
  /** Every `categoryItems` call, in order. */
  readonly categoryCalls: ({ libraryId: string; category: string } & CategoryPageRequest)[] = [];

  constructor(options: CategoriesOptions = {}) {
    super(options);
    this.#categories = mapOf(options.categories);
  }

  /** Make only `categories` fail, as a request that times out does. */
  failCategoriesWith(error: ContentServerError): void {
    this.#categoriesFailure = error;
  }

  /** Make only `categoryItems` of one Category fail, by its lookup name. */
  failCategoryItemsWith(category: string, error: ContentServerError): void {
    this.#categoryItemsFailures.set(category, error);
  }

  override recover(): void {
    super.recover();
    this.#categoriesFailure = undefined;
    this.#categoryItemsFailures.clear();
  }

  categories(libraryId: string): Promise<Result<Category[], ContentServerError>> {
    const failure = this.failure ?? this.#categoriesFailure;
    if (failure) return Promise.resolve(err(failure));
    if (!this.serves(libraryId)) return Promise.resolve(this.notFound());
    const listed = (this.#categories.get(libraryId) ?? []).filter((category) => category.listed !== false);
    return Promise.resolve(ok(listed.map(({ key, name }) => ({ key, name }))));
  }

  categoryItems(
    libraryId: string,
    category: string,
    page: CategoryPageRequest,
  ): Promise<Result<CategoryItemsPage, ContentServerError>> {
    this.categoryCalls.push({ libraryId, category, ...page });
    const failure = this.failure ?? this.#categoryItemsFailures.get(category);
    if (failure) return Promise.resolve(err(failure));
    const held = this.serves(libraryId)
      ? this.#categories.get(libraryId)?.find(({ key }) => key === category)
      : undefined;
    // Calibre answers 404 for a Category, or a Library, it does not have.
    if (!held) return Promise.resolve(this.notFound());
    const sorted = sortedItems(held.items, page.sort);
    const items = sorted.slice(page.offset, page.offset + page.limit).map(({ name, count }) => ({ name, count }));
    return Promise.resolve(ok({ total: held.items.length, items, topLevelOnly: held.topLevelOnly ?? false }));
  }
}
