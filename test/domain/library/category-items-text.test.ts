// What calibre_list_category_items says (#182), as whole texts: a page with its caveats, which appear
// only when they apply, the summary of an empty page, and the Category list of category_not_found.
import { describe, expect, it } from "vitest";
import { UNTRUSTED_FENCE_LEGEND, untrustedFence } from "../../../src/domain/book-text/untrusted-fence.js";
import {
  CATEGORY_ITEMS_LIMIT,
  describeNameFilterRefused,
  describeNameFilterTimeout,
  formatFoundCategoryItems,
} from "../../../src/domain/library/category-items-text.js";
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

/** The page of one tag, as text. */
const textFor = (name: string): string =>
  formatFoundCategoryItems(page({ total: 1, items: [{ name, count: 1, query: `tags:"=${name}"` }] }), fence);

// A query goes inside the fence when it is long, or when it would break its line (#871).
describe("formatFoundCategoryItems, a query that cannot stand bare (#871)", () => {
  it("fences a query of 201 characters, whole, after its label", () => {
    const name = "a".repeat(193);
    expect(textFor(name)).toContain(`\n- 1 Book, query: ${fence.wrap(`tags:"=${name}"`)}\n${fence.wrap(name)}\n`);
  });

  it("leaves a query of 200 characters bare", () => {
    const name = "a".repeat(192);
    expect(textFor(name)).toContain(`\n- 1 Book, query: tags:"=${name}"\n${fence.wrap(name)}\n`);
  });

  it.each(["\n", "\r", "\u2028"])("fences a short query whose name holds the line break %j", (lineBreak) => {
    const name = `one${lineBreak}two`;
    expect(textFor(name)).toContain(`\n- 1 Book, query: ${fence.wrap(`tags:"=${name}"`)}\n${fence.wrap(name)}\n`);
  });

  it("leaves a short query bare when its name holds a tab", () => {
    expect(textFor("one\ttwo")).toContain(`\n- 1 Book, query: tags:"=one\ttwo"\n${fence.wrap("one\ttwo")}\n`);
  });
});

describe("CATEGORY_ITEMS_LIMIT (#385)", () => {
  it("allows up to 100 items a page, 50 by default, and 0 for the number alone", () => {
    expect(CATEGORY_ITEMS_LIMIT).toEqual({ max: 100, default: 50, min: 0 });
  });
});

// A page matched with a name_filter (#451): the summary names the filter and how many of the
// Category's items matched; an empty one says how to go on; a hierarchy says what the filter saw.
describe("formatFoundCategoryItems with a name_filter", () => {
  const martins = page({
    category: { key: "authors", name: "Authors" },
    total: 2,
    items: [
      { name: "Martin Fowler", count: 3, query: 'authors:"=Martin Fowler"' },
      { name: "Robert C. Martin", count: 5, query: 'authors:"=Robert C. Martin"' },
    ],
    nameFilter: { pattern: "martin", categoryTotal: 1443 },
  });

  it("names the filter and how many of the Category's items matched", () => {
    expect(formatFoundCategoryItems(martins, fence).split("\n")[0]).toBe(
      'Authors (authors) in Library My_Books: 2 of 1443 items match name_filter "martin", sort name (A to Z), offset 0, showing 1–2:',
    );
  });

  it("writes the filter as given, backslashes and all", () => {
    const text = formatFoundCategoryItems(
      { ...martins, nameFilter: { pattern: String.raw`c\+\+`, categoryTotal: 9 } },
      fence,
    );
    expect(text).toContain(String.raw`match name_filter "c\+\+"`);
  });

  it("says no item matches, with the Category's item count", () => {
    const none = { ...martins, total: 0, items: [], nameFilter: { pattern: "tolkien", categoryTotal: 1443 } };
    expect(formatFoundCategoryItems(none, fence)).toBe(
      'Authors (authors) in Library My_Books: 0 of 1443 items match name_filter "tolkien", sort name (A to Z), offset 0. No item matches: loosen the pattern, or list without name_filter.',
    );
  });

  it("gives only the number of matches for limit 0", () => {
    expect(formatFoundCategoryItems({ ...martins, items: [] }, fence)).toBe(
      'Authors (authors) in Library My_Books: 2 of 1443 items match name_filter "martin", sort name (A to Z), offset 0. Only the number was asked for (limit 0): pass a limit to list them.',
    );
  });

  const hierarchyNote =
    "Calibre shows Tags as a hierarchy: name_filter saw only its top-level items, and both counts cover only those. An item with a dot in its name (Fiction.Classic) is not matched.";

  it("says a hierarchy's filter saw only the top-level items", () => {
    const tags = page({ topLevelOnly: true, nameFilter: { pattern: "i", categoryTotal: 2 } });
    expect(formatFoundCategoryItems(tags, fence).split("\n")[1]).toBe(hierarchyNote);
  });

  it("says so on a hierarchy with no match too", () => {
    const none = page({
      topLevelOnly: true,
      total: 0,
      items: [],
      nameFilter: { pattern: "classic", categoryTotal: 2 },
    });
    expect(formatFoundCategoryItems(none, fence)).toBe(
      `Tags (tags) in Library My_Books: 0 of 2 items match name_filter "classic", sort name (A to Z), offset 0. No item matches: loosen the pattern, or list without name_filter. ${hierarchyNote}`,
    );
  });
});

describe("the name_filter failures", () => {
  it("say why a pattern was refused and what to try in this tool's terms", () => {
    expect(describeNameFilterRefused({ code: "invalid_pattern", pattern: "(a+)+", reason: "it nests" })).toBe(
      String.raw`The name_filter "(a+)+" was refused: it nests. Plain words match as they are (martin); put a backslash before a special character such as + ( . to match it as itself (c\+\+); use no repeated group that holds a quantifier or a |, and no backreferences.`,
    );
  });

  it("say a pattern ran too long over the item names", () => {
    expect(describeNameFilterTimeout({ code: "pattern_timeout", pattern: ".*.*x", seconds: 1 })).toBe(
      'The name_filter ".*.*x" took longer than 1 s over the Category\'s item names and was stopped. Use plain words, or a simpler regex with fewer .* parts.',
    );
  });
});
