// Catalog scenarios of calibre_list_category_items; the order is the one the catalog property takes (its first is used).
import { FakeContentServer } from "../../fakes/fake-content-server.js";
import { myBooks, work, unreachable, MY, NOTHING } from "../shelves.js";
import type { Scenario } from "./scenario.js";

/** My_Books has tags, a rating, a user Category and a custom column (#182); formats answers but is not listed. */
const categorizedShelf = () =>
  new FakeContentServer({
    info: { libraries: [myBooks, work], defaultLibraryId: myBooks.id },
    categories: {
      [myBooks.id]: [
        {
          key: "rating",
          name: "Rating",
          items: [
            { name: "★★★★", count: 1 },
            { name: "★★★★★", count: 6 },
          ],
        },
        { key: "@Reading", name: "Reading", items: [{ name: "Fiction", count: 6 }] },
        { key: "#shelf", name: "Shelf", items: [{ name: "Detective shelf", count: 2 }] },
        {
          key: "tags",
          name: "Tags",
          topLevelOnly: true,
          items: [
            { name: "Classic", count: 7 },
            { name: `Editor's "pick"`, count: 1 },
            { name: "Fiction", count: 6 },
          ],
        },
        { key: "formats", name: "Formats", listed: false, items: [{ name: "EPUB", count: 8 }] },
      ],
    },
  });

export const listCategoryItemsScenarios: Scenario[] = [
  {
    title: "most used first, a page",
    tool: "calibre_list_category_items",
    args: { category: "tags", sort: "count", limit: 2 },
    server: categorizedShelf,
    logged: MY,
  },
  {
    title: "a custom column by display name",
    tool: "calibre_list_category_items",
    args: { category: "Shelf" },
    server: categorizedShelf,
    logged: MY,
  },
  {
    title: "rating items by their number of stars",
    tool: "calibre_list_category_items",
    args: { category: "rating", sort: "rating" },
    server: categorizedShelf,
    logged: MY,
  },
  {
    title: "a user Category",
    tool: "calibre_list_category_items",
    args: { category: "@Reading" },
    server: categorizedShelf,
    logged: MY,
  },
  {
    title: "only the number of items",
    tool: "calibre_list_category_items",
    args: { category: "formats", limit: 0 },
    server: categorizedShelf,
    logged: MY,
  },
  {
    title: "items found by a name filter",
    tool: "calibre_list_category_items",
    args: { category: "tags", name_filter: "fic|class" },
    server: categorizedShelf,
    logged: MY,
  },
  {
    title: "a name filter that could backtrack badly",
    tool: "calibre_list_category_items",
    args: { category: "tags", name_filter: "(a+)+" },
    server: categorizedShelf,
    logged: NOTHING,
  },
  {
    title: "unknown Category",
    tool: "calibre_list_category_items",
    args: { category: "genres" },
    server: categorizedShelf,
    logged: MY,
  },
  {
    title: "hand-made cursor",
    tool: "calibre_list_category_items",
    args: { category: "tags", cursor: "x" },
    server: categorizedShelf,
    logged: NOTHING,
  },
  {
    title: "Content Server unreachable",
    tool: "calibre_list_category_items",
    args: { category: "tags" },
    server: unreachable,
    logged: NOTHING,
  },
];
