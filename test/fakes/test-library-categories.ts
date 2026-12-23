// The Test library's Categories as the fake holds them (#182, docs/test-library.md).
import type { FakeCategory } from "./fake-content-server.js";

/** A Category's items A to Z as `[name, count, average rating]`, as #177 recorded them. */
const itemsOf = (rows: [string, number, number][]): FakeCategory["items"] =>
  rows.map(([name, count, rating]) => ({ name, count, rating }));

/** The Test library's Categories (#182), as the #177 recordings of `/ajax/categories` and `/ajax/category` have them. */
export const TEST_LIBRARY_CATEGORIES: FakeCategory[] = [
  {
    key: "authors",
    name: "Authors",
    items: itemsOf([
      ["Harold Abelson", 3, 0],
      ["Jane Austen", 2, 5],
      ["Lewis Carroll", 1, 4],
      ["Mine Çetinkaya-Rundel", 1, 0],
      ["Charles Dickens", 1, 5],
      ["Arthur Conan Doyle", 2, 5],
      ["Alexander Hamilton", 1, 0],
      ["Johanna Hardin", 1, 0],
      ["John Jay", 1, 0],
      ["Oscar Levin", 2, 5],
      ["James Madison", 1, 0],
      ["Gerald Jay Sussman", 3, 0],
      ["Julie Sussman", 3, 0],
      ["Voltaire", 2, 0],
      ["H. G. Wells", 1, 0],
      ["Sam Williams", 1, 0],
      ["Александр Пушкин", 1, 5],
    ]),
  },
  {
    key: "languages",
    name: "Languages",
    items: itemsOf([
      ["English", 16, 4.833333333333333],
      ["French", 1, 0],
      ["Russian", 1, 5],
    ]),
  },
  // #397's columns that Calibre lists as Categories: no recording reads their items, so the fake has none
  { key: "#my_rating", name: "My rating", items: [] },
  {
    key: "publisher",
    name: "Publisher",
    items: itemsOf([
      ["calibre-mcp-next test fixture (text modified: injected instructions)", 1, 4],
      ["Independently published", 2, 5],
      ["OpenIntro", 2, 5],
      ["The MIT Press", 1, 0],
    ]),
  },
  {
    key: "rating",
    name: "Rating",
    items: itemsOf([
      ["★★★★", 1, 4],
      ["★★★★★", 6, 5],
    ]),
  },
  { key: "#reading_list", name: "Reading list", items: [] },
  // #497's Saved search: Calibre lists it as an item with no Book count and no rating
  { key: "search", name: "Saved searches", items: itemsOf([["Detective stories", 0, 0]]) },
  { key: "series", name: "Series", items: itemsOf([["Sherlock Holmes", 2, 5]]) },
  {
    key: "#shelf",
    name: "Shelf",
    items: itemsOf([
      ["Detective shelf", 2, 5],
      ["Quarantine", 1, 4],
      ["Полка поэзии", 1, 5],
    ]),
  },
  { key: "#status", name: "Status", items: [] },
  {
    key: "tags",
    name: "Tags",
    items: itemsOf([
      ["Biography", 1, 0],
      ["Christmas", 1, 5],
      ["Classic", 7, 4.833333333333333],
      ["Computer science", 1, 0],
      ["Detective", 2, 5],
      [`Editor's "pick"`, 1, 0],
      ["Fantasy", 1, 4],
      ["Fiction", 6, 4.8],
      ["Free software", 1, 0],
      ["History", 1, 0],
      ["Mathematics", 2, 5],
      ["Nonfiction", 1, 0],
      ["Open license", 4, 5],
      ["Politics", 1, 0],
      ["Romance", 1, 5],
      ["Science fiction", 1, 0],
      ["Short stories", 2, 5],
      ["Statistics", 1, 0],
      ["Textbook", 3, 5],
      ["Поэзия", 1, 5],
    ]),
  },
  {
    key: "formats",
    name: "Formats",
    listed: false,
    items: itemsOf([
      ["EPUB", 13, 0],
      ["PDF", 6, 0],
    ]),
  },
];
