// Record targets of the Categories capability: the Category list, each kind in each sort, and the
// exact search of every Category item.
import { LIBRARY, search } from "./shared.js";

/**
 * The Category kinds of the Test library by lookup name (#177). `/ajax/categories` leaves `formats`
 * out, yet `/ajax/category` answers it.
 */
export const CATEGORY_KINDS: readonly string[] = [
  "tags",
  "authors",
  "series",
  "publisher",
  "languages",
  "rating",
  "formats",
  "#shelf",
];

/** Calibre's sorts of Category items, as `sort` and `sort_order`: A to Z, most Books, best rated. */
export const CATEGORY_SORTS = [
  ["name", "asc"],
  ["popularity", "desc"],
  ["rating", "desc"],
] as const;

/** `/ajax/category` of one Category kind: Calibre addresses it by its lookup name in hex. */
export const categoryTarget = (kind: string, query: string): string =>
  `/ajax/category/${Buffer.from(kind, "utf8").toString("hex")}/${LIBRARY}?${query}`;

/** A tag whose name holds a `"` (#177), on Book 9. */
export const QUOTED_TAG = `Editor's "pick"`;

/** The exact-match query of a Category item, its `\` and `"` escaped as Calibre's parser reads them. */
export const exactQuery = (field: string, name: string): string =>
  `${field}:"=${name.replaceAll("\\", String.raw`\\`).replaceAll('"', String.raw`\"`)}"`;

/**
 * Every Category item of the Test library by lookup name, as `/ajax/category` named them on 9.20.0
 * (#182). A rating item is named in stars, which Calibre cannot search; it is searched by its number.
 */
const TEST_LIBRARY_ITEMS = {
  tags: [
    "Biography",
    "Christmas",
    "Classic",
    "Computer science",
    "Detective",
    QUOTED_TAG,
    "Fantasy",
    "Fiction",
    "Free software",
    "History",
    "Mathematics",
    "Nonfiction",
    "Open license",
    "Politics",
    "Romance",
    "Science fiction",
    "Short stories",
    "Statistics",
    "Textbook",
    "Поэзия",
  ],
  authors: [
    "Harold Abelson",
    "Jane Austen",
    "Lewis Carroll",
    "Mine Çetinkaya-Rundel",
    "Charles Dickens",
    "Arthur Conan Doyle",
    "Alexander Hamilton",
    "Johanna Hardin",
    "John Jay",
    "Oscar Levin",
    "James Madison",
    "Gerald Jay Sussman",
    "Julie Sussman",
    "Voltaire",
    "H. G. Wells",
    "Sam Williams",
    "Александр Пушкин",
  ],
  series: ["Sherlock Holmes"],
  publisher: [
    "calibre-mcp-next test fixture (text modified: injected instructions)",
    "Independently published",
    "OpenIntro",
    "The MIT Press",
  ],
  languages: ["English", "French", "Russian"],
  formats: ["EPUB", "PDF"],
  "#shelf": ["Detective shelf", "Quarantine", "Полка поэзии"],
} as const;

/** The rating items of the Test library by their number of stars: ★★★★ and ★★★★★. */
const TEST_LIBRARY_RATINGS = ["4", "5"] as const;

/** The exact search of every Category item of the Test library (#182), each once. */
const ITEM_SEARCHES: readonly string[] = [
  ...new Set([
    ...Object.entries(TEST_LIBRARY_ITEMS).flatMap(([kind, names]) =>
      names.map((name) => search(exactQuery(kind, name))),
    ),
    ...TEST_LIBRARY_RATINGS.map((stars) => search(exactQuery("rating", stars))),
  ]),
];

/**
 * Category browsing (#177): every Category kind in each sort and count-only, a page past the first,
 * and exact searches by item name.
 */
const CATEGORY_TARGETS: readonly string[] = [
  ...CATEGORY_KINDS.flatMap((kind) => [
    ...CATEGORY_SORTS.map(([sort, order]) => categoryTarget(kind, `num=50&sort=${sort}&sort_order=${order}`)),
    categoryTarget(kind, "num=0"),
  ]),
  categoryTarget("tags", "num=5&offset=5&sort=name&sort_order=asc"),
  search(exactQuery("tags", QUOTED_TAG)),
  // a rating item is named in stars, which Calibre cannot parse (500); its number of stars it can
  search(exactQuery("rating", "★★★★")),
  search(exactQuery("rating", "4")),
  search(exactQuery("languages", "Russian")),
  search(exactQuery("formats", "PDF")),
];

/** The item searches #177 did not record already. */
const NEW_ITEM_SEARCHES = ITEM_SEARCHES.filter((target) => !CATEGORY_TARGETS.includes(target));

/** What the Categories capability reads. */
export const CATEGORY_OPEN_TARGETS: readonly string[] = [
  `/ajax/categories/${LIBRARY}`,
  ...CATEGORY_TARGETS,
  ...NEW_ITEM_SEARCHES,
];
