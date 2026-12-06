// What calibre_list_category_items says (#182), as whole texts: a page with its caveats, which appear
// only when they apply, the summary of an empty page, and the Category list of category_not_found.
import { describe, expect, it } from "vitest";
import { UNTRUSTED_FENCE_LEGEND, untrustedFence } from "../../../src/domain/book-text/untrusted-fence.js";
import { CATEGORY_ITEMS_LIMIT, formatFoundCategoryItems } from "../../../src/domain/library/category-items-text.js";
import type { FoundCategoryItems } from "../../../src/domain/library/found-category-items.js";

const fence = untrustedFence("0123abcd");

const page = (over: Partial<FoundCategoryItems>): FoundCategoryItems => ({
  libraryId: "My_Books",
  category: { key: "tags", name: "Tags" },
  sort: "name",
  total: 2,
  offset: 0,
  items: [
    { name: "Classic", count: 7, query: 'tags:"=Classic"' },
    { name: "Fiction", count: 1, query: 'tags:"=Fiction"' },
  ],
  topLevelOnly: false,
  nextCursor: null,
  ...over,
});

describe("formatFoundCategoryItems", () => {
  it("gives a page whose items all carry a query, with no caveat", () => {
    expect(formatFoundCategoryItems(page({}), fence)).toBe(
      [
        "Tags (tags) in Library My_Books: 2 items, sort name (A to Z), offset 0, showing 1–2:",
        UNTRUSTED_FENCE_LEGEND,
        `- 7 Books, query: tags:"=Classic"\n${fence.wrap("Classic")}`,
        `- 1 Book, query: tags:"=Fiction"\n${fence.wrap("Fiction")}`,
        "This is the last page.",
        "To list an item's Books, pass its query to calibre_find_books.",
      ].join("\n"),
    );
  });

  it("says why when one item of the page carries no query", () => {
    const rating = page({
      category: { key: "rating", name: "Rating" },
      items: [
        { name: "★★★★", count: 1, query: 'rating:"=4"' },
        { name: "4", count: 1, query: null },
      ],
    });
    expect(formatFoundCategoryItems(rating, fence)).toContain(
      "\nCalibre has no exact search for an item of Rating by its name, so its items carry no query",
    );
  });

  it("puts the hierarchy caveat before the fence legend", () => {
    const text = formatFoundCategoryItems(page({ topLevelOnly: true }), fence);
    expect(text.split("\n").slice(1, 3)).toEqual([
      "Calibre shows Tags as a hierarchy: this lists only its top-level items, and 2 counts only those. An item with a dot in its name (Fiction.Classic) is not listed.",
      UNTRUSTED_FENCE_LEGEND,
    ]);
  });
});

describe("CATEGORY_ITEMS_LIMIT (#385)", () => {
  it("allows up to 100 items a page, 50 by default, and 0 for the number alone", () => {
    expect(CATEGORY_ITEMS_LIMIT).toEqual({ max: 100, default: 50, min: 0 });
  });
});
