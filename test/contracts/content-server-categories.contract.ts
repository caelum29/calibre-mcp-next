// What the ContentServer port promises of Categories: the list of them and the items of each (ADR-0046).
// Run by the main ContentServer contract.
import { expect, it } from "vitest";
import type { ContentServer } from "../../src/app/ports/content-server.js";
import type { CalibreWrites } from "./content-server.contract.js";
import { browsableCategories, type CategoryPageRequest } from "../../src/domain/library/category.js";
import { browsedItemQuery } from "../../src/domain/library/category-item.js";

/** A page of Category items, the first 50 unless told otherwise, as the #177 recordings ask. */
const page = (sort: CategoryPageRequest["sort"], limit = 50, offset = 0): CategoryPageRequest => ({
  sort,
  offset,
  limit,
});

/** The Categories cases of the ContentServer contract. */
export function describeCategoriesContract(makeServer: (writes?: CalibreWrites) => Promise<ContentServer>): void {
  // #182: Category browsing, as #177 recorded it on Calibre 9.20; #397's rating, series-like and
  // fixed-set columns are Categories too, by heading
  it("lists the Categories by lookup name and display name, without All books and Newest", async () => {
    expect(await (await makeServer()).categories("test-library")).toEqual({
      ok: true,
      value: [
        { key: "authors", name: "Authors" },
        { key: "languages", name: "Languages" },
        { key: "#my_rating", name: "My rating" },
        { key: "publisher", name: "Publisher" },
        { key: "rating", name: "Rating" },
        { key: "#reading_list", name: "Reading list" },
        { key: "search", name: "Saved searches" },
        { key: "series", name: "Series" },
        { key: "#shelf", name: "Shelf" },
        { key: "#status", name: "Status" },
        { key: "tags", name: "Tags" },
      ],
    });
  });

  it("gives a Category's items A to Z with their Book counts, and how many it has", async () => {
    const result = await (await makeServer()).categoryItems("test-library", "tags", page("name"));
    expect(result).toMatchObject({ ok: true, value: { total: 20, topLevelOnly: false } });
    expect(result.ok && result.value.items.slice(0, 3)).toEqual([
      { name: "Biography", count: 1 },
      { name: "Christmas", count: 1 },
      { name: "Classic", count: 7 },
    ]);
  });

  it("gives authors A to Z by author sort", async () => {
    const result = await (await makeServer()).categoryItems("test-library", "authors", page("name"));
    expect(result.ok && result.value.items.slice(0, 3).map((item) => item.name)).toEqual([
      "Harold Abelson",
      "Jane Austen",
      "Lewis Carroll",
    ]);
  });

  it("gives the most used items first for count, ties A to Z", async () => {
    const result = await (await makeServer()).categoryItems("test-library", "tags", page("count"));
    expect(result.ok && result.value.items.slice(0, 7)).toEqual([
      { name: "Classic", count: 7 },
      { name: "Fiction", count: 6 },
      { name: "Open license", count: 4 },
      { name: "Textbook", count: 3 },
      { name: "Detective", count: 2 },
      { name: "Mathematics", count: 2 },
      { name: "Short stories", count: 2 },
    ]);
  });

  it("gives the best rated items first for rating, ties most used first", async () => {
    const result = await (await makeServer()).categoryItems("test-library", "tags", page("rating"));
    expect(result.ok && result.value.items.slice(0, 4).map((item) => item.name)).toEqual([
      "Open license",
      "Textbook",
      "Detective",
      "Mathematics",
    ]);
  });

  it("gives a later page from its offset", async () => {
    const result = await (await makeServer()).categoryItems("test-library", "tags", page("name", 5, 5));
    expect(result).toEqual({
      ok: true,
      value: {
        total: 20,
        topLevelOnly: false,
        items: [
          { name: 'Editor\'s "pick"', count: 1 },
          { name: "Fantasy", count: 1 },
          { name: "Fiction", count: 6 },
          { name: "Free software", count: 1 },
          { name: "History", count: 1 },
        ],
      },
    });
  });

  it("gives only the number of items for limit 0", async () => {
    const result = await (await makeServer()).categoryItems("test-library", "#shelf", page("name", 0));
    expect(result).toEqual({ ok: true, value: { total: 3, items: [], topLevelOnly: false } });
  });

  it("answers formats, which the list of Categories leaves out", async () => {
    const result = await (await makeServer()).categoryItems("test-library", "formats", page("name"));
    expect(result).toEqual({
      ok: true,
      value: {
        total: 2,
        topLevelOnly: false,
        items: [
          { name: "EPUB", count: 13 },
          { name: "PDF", count: 6 },
        ],
      },
    });
  });

  it("names rating items in stars", async () => {
    const result = await (await makeServer()).categoryItems("test-library", "rating", page("name"));
    expect(result.ok && result.value.items).toEqual([
      { name: "★★★★", count: 1 },
      { name: "★★★★★", count: 6 },
    ]);
  });

  // it calls `search` too, but it tests that `categoryItems` counts what its query finds, so it stays with Categories
  it("finds exactly an item's Books with its query, for every item of every Category", async () => {
    const server = await makeServer();
    const listed = await server.categories("test-library");
    const keys = browsableCategories(listed.ok ? listed.value : []).map((category) => category.key);
    const checked: string[] = [];
    const wrong: string[] = [];
    for (const key of keys) {
      const items = await server.categoryItems("test-library", key, page("name"));
      for (const { name, count } of items.ok ? items.value.items : []) {
        const query = browsedItemQuery(key, name);
        // no exact search by item name (here a Saved search, which Calibre gives no Book count): nothing to compare
        if (query === null) continue;
        const found = await server.search("test-library", query, { offset: 0, limit: 20 });
        checked.push(query);
        const total = found.ok ? found.value.total : found.error.code;
        if (total !== count) wrong.push(`${query}: ${count} Books listed, ${total} found`);
      }
    }
    expect(wrong).toEqual([]);
    expect(checked).toHaveLength(52);
  });
}
