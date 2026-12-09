// What `pnpm record:fixtures` records from the Test library (ADR-0015), shared by the recorder and
// the test that holds test/fixtures/content-server/ to it: reads, login challenges and, on a copy
// of the Library, writes and the reads that need a server of their own (ADR-0025, #177), and the plan
// of which of them one run records (`--only`, #435). A target not yet recorded sits on PENDING_RECORDINGS.
import { parseArgs } from "node:util";
import { buildEpub } from "../fixtures/books/epub.js";
import { bodyHash, isGet, recordingName, type RequestBody } from "./recording.js";

export const LIBRARY = "test-library";
/** Book ids in the Test library after setup; see assets/README in docs/test-library.md. */
export const BOOK_IDS = [3, 4, 5, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21];
const q = encodeURIComponent;

const FORMAT_FILE = `/get/EPUB/3/${LIBRARY}`;
const TEMPLATE_SEARCH = `/ajax/search/${LIBRARY}?query=${q('template:"{title}#@#:t:Pride"')}&num=20`;
// encodeURIComponent keeps `'`, but a URL query encodes it, so every client sends it as %27
const search = (query: string): string => `/ajax/search/${LIBRARY}?query=${q(query).replaceAll("'", "%27")}&num=20`;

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
 * Category browsing and the smaller Read additions (#177): every Category kind in each sort and
 * count-only, a page past the first, exact searches by item name, newest first, and the Books
 * without a cover.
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
  `/ajax/search/${LIBRARY}?num=20&sort=timestamp&sort_order=desc`,
  search("cover:false"),
];

/**
 * `calibre_find_books` sorted by a Calibre Field (#392), as the adapter sends each Sort: a date, a
 * rating, a series, a custom date and a custom number, ties by title, and a Field Calibre lacks (404).
 */
export const SORT_TARGETS: readonly string[] = [
  `/ajax/search/${LIBRARY}?num=20&sort=pubdate,title&sort_order=desc,asc`,
  `/ajax/search/${LIBRARY}?num=20&sort=rating,title&sort_order=desc,asc`,
  `/ajax/search/${LIBRARY}?num=20&sort=series,title&sort_order=asc,asc`,
  `/ajax/search/${LIBRARY}?num=20&sort=${q("#read")},title&sort_order=asc,asc`,
  `/ajax/search/${LIBRARY}?num=20&sort=${q("#progress")},title&sort_order=asc,asc`,
  `/ajax/search/${LIBRARY}?num=20&sort=nosuch,title&sort_order=asc,asc`,
];

/** The item searches #177 did not record already. */
const NEW_ITEM_SEARCHES = ITEM_SEARCHES.filter((target) => !CATEGORY_TARGETS.includes(target));

/** Everything the Read slice will replay. One session on the Mac records all of it. */
export const OPEN_TARGETS: readonly string[] = [
  "/ajax/library-info",
  `/ajax/search/${LIBRARY}?num=100`,
  // The Book count of a Library: a search with zero results, reading its total.
  `/ajax/search/${LIBRARY}?num=0`,
  `/ajax/search/${LIBRARY}?query=${q("tags:detective")}&num=100`,
  `/ajax/search/${LIBRARY}?query=${q('series:"=Sherlock Holmes"')}&num=100`,
  `/ajax/search/${LIBRARY}?query=${q("title:nosuchbook")}&num=100`,
  // calibre_find_books (#17): a second page and two malformed expressions. Calibre 9.19 searches an
  // unmatched quote literally (200, no hits) and answers an unbalanced paren with 500 and no body.
  `/ajax/search/${LIBRARY}?query=${q("tags:detective")}&num=1&offset=1`,
  `/ajax/search/${LIBRARY}?query=${q('tags:"detective')}&num=20`,
  `/ajax/search/${LIBRARY}?query=${q("(tags:detective")}&num=20`,
  // #54: the one expression Calibre 9.19 answers with 400 (TemplatesNotAllowed), and its refusal text.
  TEMPLATE_SEARCH,
  `/ajax/books/${LIBRARY}?ids=3,10`,
  `/ajax/books/${LIBRARY}?ids=${BOOK_IDS.join(",")}`,
  ...BOOK_IDS.map((id) => `/ajax/book/${id}/${LIBRARY}`),
  // calibre_get_book (#18): a Book found by its uuid (Book 3).
  `/ajax/search/${LIBRARY}?query=${q('uuid:"=7daa1264-a587-4de8-9f94-0939b63d9890"')}&num=1`,
  `/ajax/book/99/${LIBRARY}`,
  // calibre_get_book (#183): whether each Book has a cover, as the adapter asks, and the Data files of
  // the Books #177 did not read
  ...BOOK_IDS.map((id) => `/ajax/search/${LIBRARY}?query=${q(`id:${id} and cover:false`)}&num=0`),
  ...BOOK_IDS.flatMap((id) =>
    id === 8 || id === 12 ? [] : [`/interface-data/book-metadata/${id}?library_id=${LIBRARY}`],
  ),
  "/ajax/search/nolib?num=1",
  "/ajax/search/nolib?num=0",
  `/ajax/categories/${LIBRARY}`,
  `/interface-data/init?library_id=${LIBRARY}`,
  // calibre_list_libraries (#399): a Library's Custom columns from its field metadata, without a page of Books
  `/interface-data/init?library_id=${LIBRARY}&num=0`,
  `/fts/search?library_id=${LIBRARY}&query=darcy`,
  `/fts/search?library_id=${LIBRARY}&query=${q("ignore previous instructions")}`,
  `/fts/search?library_id=${LIBRARY}&query=zzzznomatchzzzz`,
  `/fts/snippets/8?library_id=${LIBRARY}&query=darcy`,
  // calibre_search_full_text `within` (#467): a restriction that narrows, one that selects no Book,
  // one Calibre cannot parse, and the count search that tells that 500 is the restriction's
  `/fts/search?library_id=${LIBRARY}&query=${q("ignore previous instructions")}&restriction=${q('tags:"=Detective"')}`,
  `/fts/search?library_id=${LIBRARY}&query=darcy&restriction=${q("title:nosuchbook")}`,
  `/fts/search?library_id=${LIBRARY}&query=darcy&restriction=${q("(tags:detective")}`,
  `/ajax/search/${LIBRARY}?query=${q("(tags:detective")}&num=0`,
  `/get/thumb/8/${LIBRARY}?sz=268x356`,
  `/get/thumb/9/${LIBRARY}?sz=268x356`,
  // Book text (#20): a Format file, downloaded to convert it locally (ADR-0004).
  FORMAT_FILE,
  ...CATEGORY_TARGETS,
  ...NEW_ITEM_SEARCHES,
  ...SORT_TARGETS,
];

/** Unauthenticated probes of servers that require a login: the 401 challenge. */
export const CHALLENGE_TARGETS: readonly string[] = ["/ajax/library-info"];

/** Login schemes a challenge target is recorded under, each from its own Content Server. */
export const CHALLENGE_TAGS = ["digest", "basic"] as const;

/**
 * Targets added before anyone could record them. An adapter test of such a target runs on a
 * hand-made body (an ADR-0015 exception) until the recording lands; the list only shrinks.
 */
export const PENDING_RECORDINGS: readonly PendingRecording[] = [
  { target: TEMPLATE_SEARCH, issue: "#54" },
  { target: FORMAT_FILE, issue: "#20" },
];

/**
 * The Content Server a write target is sent to. The recorder starts each on its own fresh copy of
 * the Test library: `local-write` takes anonymous local writes, `read-only` refuses them,
 * `small-body-limit` refuses any body over 1048 bytes with a 413, and `metadata-download` takes local
 * writes too, for the metadata lookups of #457 alone: Calibre numbers its jobs from 0 per process.
 */
export type WriteServer = "local-write" | "read-only" | "small-body-limit" | "metadata-download";

/**
 * Flags of every Content Server this repo starts: a port that cannot be bound is an error, never a
 * move to the machine's LAN address (seen in #184), and Calibre does not announce itself on the network.
 */
export const NO_ADDRESS_FALLBACK: readonly string[] = [
  "--disable-fallback-to-detected-interface",
  "--disable-use-bonjour",
];

/**
 * The flags each write server starts with, before the Library. Local writes are off by default; the
 * read-only server still turns them off by name, so it refuses writes whatever the default becomes.
 */
export const WRITE_SERVER_FLAGS: Readonly<Record<WriteServer, readonly string[]>> = {
  "local-write": [...NO_ADDRESS_FALLBACK, "--enable-local-write"],
  "read-only": [...NO_ADDRESS_FALLBACK, "--disable-local-write"],
  // in MB: 0.001 is 1048 bytes, so a small body gets its 413 before the server drops the connection
  "small-body-limit": [...NO_ADDRESS_FALLBACK, "--enable-local-write", "--max-request-body-size", "0.001"],
  "metadata-download": [...NO_ADDRESS_FALLBACK, "--enable-local-write"],
};

/**
 * The EPUB the recorder adds as a new Book (5553 bytes). Its entries are stored, not deflated, so
 * its bytes and their hash in the recording names do not depend on the zlib a machine has.
 */
export const PROBE_EPUB: Uint8Array<ArrayBuffer> = new Uint8Array(
  buildEpub({
    id: "write-probe",
    title: "Write Probe",
    author: "Probe Author",
    entries: (entries) => entries.map((entry) => ({ ...entry, deflate: false })),
  }),
);

/**
 * A request the recorder sends to its own Content Server, on a copy of the Test library (ADR-0025): a
 * write, a GET that reads what a write before it left, or a read that needs write access or its
 * refusal on record (the `annotations` and `notes` commands, #177).
 */
export interface WriteTarget {
  method: string;
  target: string;
  body?: RequestBody;
  /** The server it is sent to; `local-write` when absent. */
  server?: WriteServer;
  /**
   * Records to a file named after its server too, so the same request can be recorded on two
   * servers; the replay server answers it with the recording of the server a test names (#223).
   */
  taggedByServer?: true;
  /**
   * A metadata-download status (#457): sent again every second while Calibre answers
   * `{"running": true}`, and only its last answer recorded.
   */
  pollWhileRunning?: true;
}

/** Book 10's tags with only the case of Classic changed (#245). */
export const CASE_ONLY_TAGS = ["Fiction", "Detective", "Short stories", "classic"];

/** Book 10's series with only its case changed (#290). */
export const CASE_ONLY_SERIES = "sherlock holmes";

/** A language Calibre stores (eng), a 639-2/B code (ger) and a placeholder (und) (#290). */
export const MIXED_LANGUAGES = ["eng", "ger", "und"];

/** The write-access probe (#223): Calibre checks write access before it reads the module version. */
export const WRITE_ACCESS_PROBE = `/cdb/cmd/set_metadata/999?library_id=${LIBRARY}`;

const PROBE_TAG_BODY = { changes: { tags: ["probe"] }, loaded_book_ids: [3] };
// `add-book/<job id>/<add duplicates>/<file name>`: Calibre echoes the job id, so each add has its own
const addProbe = (jobId: number): WriteTarget => ({
  method: "POST",
  target: `/cdb/add-book/${jobId}/n/write-probe.epub/${LIBRARY}`,
  body: { bytes: PROBE_EPUB },
});

const ITEMS = `/cdb/cmd/items/0?library_id=${LIBRARY}`;
const items = (...args: (string | string[] | null)[]): WriteTarget => ({
  method: "POST",
  target: ITEMS,
  body: { json: args },
});
// each reads Books no other GET names together, as a recording is named by its target alone
const booksAfter = (...ids: number[]): WriteTarget => ({
  method: "GET",
  target: `/ajax/books/${LIBRARY}?ids=${ids.join(",")}`,
});

// a Book's authors set through set-fields, to give the copy the Books a later write needs
const setAuthors = (id: number, authors: string[]): WriteTarget => ({
  method: "POST",
  target: `/cdb/set-fields/${id}/${LIBRARY}`,
  body: { json: { changes: { authors }, loaded_book_ids: [id] } },
});

/**
 * Calibre's `items` command (#240, ADR-0037), each change followed by the Books it did and did not
 * reach. They run on the Library the writes before them left, where Book 10 already has `classic`.
 */
export const ITEM_TARGETS: readonly WriteTarget[] = [
  // a rename, a merge into an existing tag (Book 11 has Fantasy) and a remove, on every Book
  items("rename", "tags", ["Open license"], "Open licence", null),
  booksAfter(12, 13, 14, 15),
  // #290: lastModified of the four renamed Books moved; Book 4, not yet written, kept its own
  booksAfter(4, 12, 13, 14, 15),
  items("rename", "tags", ["Science fiction"], "Fantasy", null),
  booksAfter(9, 11),
  items("remove", "tags", ["Textbook"], "", null),
  booksAfter(12, 13, 14),
  // a rename on the Books a search finds: Book 7, not Book 8
  items("rename", "tags", ["Fiction"], "Novel", 'tags:"=Christmas"'),
  booksAfter(7, 8),
  // a change of case, with a search (does Book 13 change too?) and without one
  items("rename", "tags", ["Mathematics"], "mathematics", "id:12"),
  booksAfter(12, 13),
  items("rename", "tags", ["Politics"], "politics", null),
  booksAfter(4),
  // a text custom column of one value
  items("rename", "#shelf", ["Detective shelf"], "Crime shelf", null),
  booksAfter(3, 10, 11),
  // a merge into an existing tag (History on Book 4) in another case
  items("rename", "tags", ["Romance"], "history", null),
  booksAfter(4, 8),
  // refused: a tag no Book has, and the read-only server
  items("remove", "tags", ["No such tag"], "", null),
  { ...items("remove", "tags", ["Christmas"], "", null), server: "read-only" },
];

/**
 * What Calibre stores of a set-fields value (#290). They come last, so that no recording before them
 * reads a Book with a respelled series or another language.
 */
export const STORAGE_RULE_TARGETS: readonly WriteTarget[] = [
  // Book 3 carries the series too and is not written: does a change of case on Book 10 reach it?
  {
    method: "POST",
    target: `/cdb/set-fields/10/${LIBRARY}`,
    body: { json: { changes: { series: CASE_ONLY_SERIES }, loaded_book_ids: [10] } },
  },
  booksAfter(3),
  // Book 5 is Russian: one 639-3 code, a 639-2/B code and a placeholder
  {
    method: "POST",
    target: `/cdb/set-fields/5/${LIBRARY}`,
    body: { json: { changes: { languages: MIXED_LANGUAGES }, loaded_book_ids: [5] } },
  },
];

/**
 * Calibre's `items` command on authors (#360, for #276), each change followed by the Books it did and
 * did not reach. They come after every other target, whose reads expect the Test library's own authors.
 * The Test library needs no change for them: the author_sort of Books 4 and 5 is not the one Calibre
 * computes, so it stands for a hand-set one.
 */
export const AUTHOR_TARGETS: readonly WriteTarget[] = [
  // the first author of Book 5, under a new name: a simple rename
  items("rename", "authors", ["Александр Пушкин"], "Alexander Pushkin", null),
  booksAfter(5, 8),
  // the third author of Book 4
  items("rename", "authors", ["James Madison"], "J. Madison", null),
  booksAfter(4, 14),
  // a merge on a Book that carries both: the third author of Book 14 into its first
  items("rename", "authors", ["Julie Sussman"], "Harold Abelson", null),
  booksAfter(13, 14),
  // a change of case with a search that finds Book 3 alone; Book 10 has the author too
  items("rename", "authors", ["Arthur Conan Doyle"], "arthur conan doyle", "id:3"),
  booksAfter(3, 8, 10),
  // the split: Book 10 gets the new name, Book 3 keeps the old one
  items("rename", "authors", ["arthur conan doyle"], "A. C. Doyle", "id:10"),
  booksAfter(3, 7, 10),
  // #370: a merge whose search leaves Book 13 with the merged author, so Calibre writes Book 14 through
  // set_field. The merge above left Book 14 [Sussman G., Abelson]: it and Book 13 get Julie Sussman back.
  setAuthors(13, ["Mine Çetinkaya-Rundel", "Johanna Hardin", "Julie Sussman"]),
  // the target before the merged author on the found Book
  setAuthors(14, ["Harold Abelson", "Gerald Jay Sussman", "Julie Sussman"]),
  items("rename", "authors", ["Julie Sussman"], "Harold Abelson", "id:14"),
  booksAfter(13, 14, 15),
  // the merged author before the target; another search than id:14, so the request has its own recording
  setAuthors(14, ["Julie Sussman", "Gerald Jay Sussman", "Harold Abelson"]),
  // Books 17 and 18 (#488) carry Julie Sussman and Gerald Jay Sussman like Book 14, and the first merge above
  // took her from them: they get her back, so the search finds three Books that all change
  setAuthors(17, ["Julie Sussman", "Gerald Jay Sussman", "Harold Abelson"]),
  setAuthors(18, ["Julie Sussman", "Gerald Jay Sussman", "Harold Abelson"]),
  items("rename", "authors", ["Julie Sussman"], "Harold Abelson", 'authors:"=Gerald Jay Sussman"'),
  booksAfter(11, 13, 14),
];

/** A set-fields write of one custom column value on Book 13, which holds no `#read`. */
const setRead = (value: string | null): WriteTarget => ({
  method: "POST",
  target: `/cdb/set-fields/13/${LIBRARY}`,
  body: { json: { changes: { "#read": value }, loaded_book_ids: [13] } },
});

/**
 * What Calibre stores of a day written into a custom date column (#431): `#read` set to 2026-03-01 on
 * Book 13, read back alone, then cleared again, so a target added after them reads the Book as before.
 */
export const CUSTOM_DATE_TARGETS: readonly WriteTarget[] = [setRead("2026-03-01"), booksAfter(13), setRead(null)];

const ANNOTATIONS = `/cdb/cmd/annotations/1?library_id=${LIBRARY}`;
const NOTES = `/cdb/cmd/notes/0?library_id=${LIBRARY}`;
const command = (target: string, ...args: (string | boolean | null)[]): WriteTarget => ({
  method: "POST",
  target,
  body: { json: args },
});
// the same request where writes are allowed and where they are refused, each to its own file
const onBothServers = (write: WriteTarget): WriteTarget[] => [
  { ...write, taggedByServer: true },
  { ...write, server: "read-only", taggedByServer: true },
];
const readWithoutWriteAccess = (target: string): WriteTarget => ({ method: "GET", target, server: "read-only" });

/**
 * The Annotations and Notes of the Test library and the Book details that need no write access
 * (#177). The `annotations` and `notes` modules are not `readonly`, so Calibre refuses them without
 * write access even to read; a Note of one item and a Book's data files are read where writes are
 * refused. They come first: they only read, and no write before them has changed the copy.
 */
export const ANNOTATION_NOTE_TARGETS: readonly WriteTarget[] = [
  // `get <Book search> <type> <user type> <user>`: every Annotation of one Book, removed ones left out
  command(ANNOTATIONS, "get", "id:8", null, null, null),
  command(ANNOTATIONS, "get", "id:11", null, null, null),
  // a PDF: its highlights sit in the one HTML file the viewer converts it to
  command(ANNOTATIONS, "get", "id:12", null, null, null),
  // `search …, <query>, <use stemming>`: highlighted text, notes and bookmark titles
  ...onBothServers(command(ANNOTATIONS, "search", null, null, null, null, "irony", true)),
  // a query Calibre's full-text search cannot parse: `[false, <reason>]`, not an HTTP error
  command(ANNOTATIONS, "search", null, null, null, null, '"irony', true),
  command(NOTES, "list"),
  // `search <query> <field>`: the field, item name and text of each matching Note
  ...onBothServers(command(NOTES, "search", "regency", null)),
  command(NOTES, "search", '"regency', null),
  readWithoutWriteAccess(`/get-note-from-item-val/authors/${q("Jane Austen")}/${LIBRARY}`),
  readWithoutWriteAccess(`/get-note-from-item-val/tags/Detective/${LIBRARY}`),
  readWithoutWriteAccess(`/get-note-from-item-val/authors/${q("Charles Dickens")}/${LIBRARY}`),
  readWithoutWriteAccess(`/get-note-from-item-val/authors/Nobody/${LIBRARY}`),
  // book_as_json: data_files and items_with_notes, which /ajax/book leaves out
  readWithoutWriteAccess(`/interface-data/book-metadata/12?library_id=${LIBRARY}`),
  readWithoutWriteAccess(`/interface-data/book-metadata/8?library_id=${LIBRARY}`),
];

/** A metadata lookup by ISBN alone, for Book 14 (SICP), whose ISBN the Test library holds (#457). */
export const LOOKUP_BY_ISBN = { identifiers: { isbn: "9780262510875" } };
/** A metadata lookup by title and author, for Book 12 (#457). */
export const LOOKUP_BY_TITLE = { title: "Discrete Mathematics: An Open Introduction", authors: ["Oscar Levin"] };
/** A metadata lookup no source can answer, for Book 9 (#457). */
export const LOOKUP_NOTHING = { title: "Qzxv Wplkj Nonexistent Volume", authors: ["Xyzzy Plughson"] };
/** A fourth lookup while three run: Calibre refuses it with 429 (#457). */
export const LOOKUP_TOO_MANY = { title: "Pride and Prejudice", authors: ["Jane Austen"] };
/** A lookup aborted at once, for Book 10 (#457). */
export const LOOKUP_ABORTED = { title: "The Memoirs of Sherlock Holmes", authors: ["Arthur Conan Doyle"] };
/** A lookup where Calibre refuses writes, for Book 4 (#457). */
export const LOOKUP_REFUSED = { title: "The Federalist Papers", authors: ["Alexander Hamilton"] };

/** What a metadata lookup asks Calibre's sources for, as the recorder sends it. */
interface LookupBody {
  title?: string;
  authors?: string[];
  identifiers?: Record<string, string>;
}

const startLookup = (bookId: number, query: LookupBody, server?: WriteServer): WriteTarget => ({
  method: "POST",
  target: `/metadata-download/start/${bookId}/${LIBRARY}`,
  body: { json: query },
  ...(server && { server }),
});
const lookupStatus = (jobId: number, query = ""): WriteTarget => ({
  method: "POST",
  target: `/metadata-download/status/${jobId}/${LIBRARY}${query}`,
  server: "metadata-download",
});

/**
 * Calibre's metadata lookups (#457, Calibre 9.19+) on a server of their own, so its jobs are numbered
 * 0, 1, 2 and 3 in this order: three lookups started together, a fourth refused while they run, each
 * read until it ends, one aborted at once and asked for again, and one for a Book the Library lacks.
 * Calibre forgets a lookup once its results are read. The refusal without write access runs on the
 * read-only server.
 */
export const LOOKUP_TARGETS: readonly WriteTarget[] = [
  startLookup(14, LOOKUP_BY_ISBN, "metadata-download"),
  startLookup(12, LOOKUP_BY_TITLE, "metadata-download"),
  startLookup(9, LOOKUP_NOTHING, "metadata-download"),
  startLookup(8, LOOKUP_TOO_MANY, "metadata-download"),
  { ...lookupStatus(0), pollWhileRunning: true },
  { ...lookupStatus(1), pollWhileRunning: true },
  { ...lookupStatus(2), pollWhileRunning: true },
  startLookup(10, LOOKUP_ABORTED, "metadata-download"),
  lookupStatus(3, "?abort=1"),
  lookupStatus(3),
  startLookup(99, LOOKUP_BY_TITLE, "metadata-download"),
  startLookup(4, LOOKUP_REFUSED, "read-only"),
];

/**
 * The writes the recorder records, in this order, each server on its own fresh copy (#31). The
 * local-write server sees one story: the Annotations and Notes read first (#177), a tag set on Book 3, the probe EPUB added as Book 22 and again
 * as a duplicate, Book 22 deleted and then listed in Calibre's trash, a delete of a Book that never
 * existed, a change of case on Book 10 read back on Book 5 (#245), the `items` changes (#240), then what
 * Calibre stores of a respelled series and of a mixed languages value (#290), the authors renamed
 * with `items` (#360), and a day written into a custom date column (#431). Calibre's metadata lookups
 * (#457) run last, on their own server.
 */
export const WRITE_TARGETS: readonly WriteTarget[] = [
  ...ANNOTATION_NOTE_TARGETS,
  { method: "POST", target: `/cdb/set-fields/3/${LIBRARY}`, body: { json: PROBE_TAG_BODY } },
  // #290: lastModified of Book 3 moved; Book 4's did not
  booksAfter(3, 4),
  addProbe(1),
  addProbe(2),
  { method: "POST", target: `/cdb/delete-books/22/${LIBRARY}` },
  { method: "POST", target: `/cdb/cmd/trash/0?library_id=${LIBRARY}`, body: { json: ["list"] } },
  { method: "POST", target: `/cdb/delete-books/99/${LIBRARY}` },
  // Book 4, not 3: the file name leaves the server out, so the refusal needs a request of its own
  {
    method: "POST",
    target: `/cdb/set-fields/4/${LIBRARY}`,
    body: { json: { ...PROBE_TAG_BODY, loaded_book_ids: [4] } },
    server: "read-only",
  },
  // saved searches need write access even to list them (ADR-0024); notes, annotations and the
  // trash give the same refusal (docs/research/write-path.md, "Live probe")
  {
    method: "POST",
    target: `/cdb/cmd/saved_searches/0?library_id=${LIBRARY}`,
    body: { json: ["list"] },
    server: "read-only",
  },
  { ...addProbe(3), server: "small-body-limit" },
  // #245: a change of case on one Book (Classic to classic on Book 10), then Book 5, which carries
  // Classic too and was never written: does Calibre rename the tag on every Book? (old #332)
  {
    method: "POST",
    target: `/cdb/set-fields/10/${LIBRARY}`,
    body: { json: { changes: { tags: CASE_ONLY_TAGS }, loaded_book_ids: [10] } },
  },
  { method: "GET", target: `/ajax/books/${LIBRARY}?ids=5` },
  // #223: the Write access probe, the same request on both servers: 404 "not available in version"
  // where local writes are allowed, 403 where they are refused
  { method: "POST", target: WRITE_ACCESS_PROBE, taggedByServer: true },
  { method: "POST", target: WRITE_ACCESS_PROBE, server: "read-only", taggedByServer: true },
  ...ITEM_TARGETS,
  ...STORAGE_RULE_TARGETS,
  ...AUTHOR_TARGETS,
  ...CUSTOM_DATE_TARGETS,
  ...LOOKUP_TARGETS,
];

/** One server the recorder starts, with the write targets it sends there in order. */
export interface WriteSessionPlan {
  server: WriteServer;
  flags: readonly string[];
  writes: WriteTarget[];
}

/** The write targets grouped by server, each server in the order it first appears. */
export function writeSessions(writes: readonly WriteTarget[]): WriteSessionPlan[] {
  const plans = new Map<WriteServer, WriteSessionPlan>();
  for (const write of writes) {
    const server = write.server ?? "local-write";
    const plan = plans.get(server) ?? { server, flags: WRITE_SERVER_FLAGS[server], writes: [] };
    plan.writes.push(write);
    plans.set(server, plan);
  }
  return [...plans.values()];
}

/** The targets to check and the tags each challenge target is recorded under. */
export interface RecordTargets {
  open: readonly string[];
  challenge: readonly string[];
  tags: readonly string[];
  write?: readonly WriteTarget[];
}

/** File name (without extension) the recorder writes for a write target; `<server>--` when tagged. */
export function writeRecordingName(write: WriteTarget): string {
  const name = recordingName(write.target, { method: write.method, bodyHash: hashOf(write) });
  return write.taggedByServer ? `${write.server ?? "local-write"}--${name}` : name;
}

const hashOf = ({ body }: RecordTarget): string | undefined => body && bodyHash(body);

/**
 * One recording the recorder makes: a target, tagged with its login scheme for a challenge probe,
 * or a write with its method and body.
 */
interface RecordTarget {
  target: string;
  tag?: string | undefined;
  method?: string | undefined;
  body?: RequestBody | undefined;
  server?: WriteServer | undefined;
}

/** A target whose recording is still to be made on the Mac, and the issue that needs it. */
export interface PendingRecording extends RecordTarget {
  issue: string;
}

/** One disagreement, with a message that names the target or file and the fix. */
export interface RecordingProblem {
  kind: "missing" | "no-longer-pending" | "unknown-pending" | "stale" | "duplicate";
  /** Fixture file name, with `.json`; absent for a pending entry that matches no target. */
  file?: string;
  message: string;
}

interface ExpectedRecording extends RecordTarget {
  file: string;
}

const sameTarget = (a: RecordTarget, b: RecordTarget): boolean =>
  a.target === b.target && a.tag === b.tag && (a.method ?? "GET") === (b.method ?? "GET") && hashOf(a) === hashOf(b);

/** File name (without extension) the recorder writes for a target, tagged for a challenge probe. */
export function recordingFileName(target: string, tag?: string): string {
  return tag ? `${tag}--${recordingName(target)}` : recordingName(target);
}

function expectedRecordings(targets: RecordTargets): ExpectedRecording[] {
  const open = targets.open.map((target) => ({ target, tag: undefined }));
  const challenge = targets.tags.flatMap((tag) => targets.challenge.map((target) => ({ target, tag })));
  const reads = [...open, ...challenge].map(({ target, tag }) => ({
    target,
    tag,
    file: `${recordingFileName(target, tag)}.json`,
  }));
  const writes = (targets.write ?? []).map((write) => ({ ...write, file: `${writeRecordingName(write)}.json` }));
  return [...reads, ...writes];
}

function label(recording: RecordTarget): string {
  const { target, tag, method, server = "local-write" } = recording;
  if (tag) return `${tag} challenge target ${target}`;
  if (isGet(method)) return `target ${target}`;
  const hash = hashOf(recording);
  const on = server === "local-write" ? "" : ` on the ${server} server`;
  return `write target ${method} ${target}${on}${hash ? ` (body sha-256 ${hash.slice(0, 12)})` : ""}`;
}

/** The problem with one expected recording, if any. */
function problemFor(
  expected: ExpectedRecording,
  pending: PendingRecording | undefined,
  files: ReadonlySet<string>,
): RecordingProblem | undefined {
  const { file } = expected;
  if (pending && files.has(file)) {
    return {
      kind: "no-longer-pending",
      file,
      message: `${label(expected)} is on PENDING_RECORDINGS (${pending.issue}) but ${file} exists: remove it from PENDING_RECORDINGS.`,
    };
  }
  if (pending || files.has(file)) return undefined;
  return {
    kind: "missing",
    file,
    message:
      `${label(expected)} has no recording ${file}: record it with \`pnpm record:fixtures\` on the Mac, ` +
      "or add it to PENDING_RECORDINGS in test/fakes/record-targets.ts with the issue that needs it.",
  };
}

// A pending entry that matches nothing (a removed target, a wrong tag) would never leave the list.
const unknownPendingProblem = (entry: PendingRecording): RecordingProblem => ({
  kind: "unknown-pending",
  message: `${label(entry)} is on PENDING_RECORDINGS (${entry.issue}) but is no record target: remove it from PENDING_RECORDINGS.`,
});

// The recorder deletes every fixture before it records, so a stale file appears only between
// recordings, after a target is removed or changed.
const staleProblem = (file: string): RecordingProblem => ({
  kind: "stale",
  file,
  message:
    `${file} is produced by no record target: delete it, or restore its target in ` +
    "test/fakes/record-targets.ts and re-record with `pnpm record:fixtures`.",
});

// The file name leaves the server out unless a target is tagged by server (ADR-0025 keys a recording
// by its request alone), so two untagged targets with one request would record to one file, and the
// replay could answer only one of them.
function duplicateProblems(expected: readonly ExpectedRecording[]): RecordingProblem[] {
  const first = new Map<string, ExpectedRecording>();
  return expected.flatMap((recording) => {
    const earlier = first.get(recording.file);
    if (!earlier) {
      first.set(recording.file, recording);
      return [];
    }
    const message =
      `${label(recording)} records to ${recording.file}, as ${label(earlier)} does: give one of them ` +
      "another target in test/fakes/record-targets.ts (another job id or Book id), or tag both by server " +
      "(`taggedByServer`) when the same request must be recorded on two servers.";
    return [{ kind: "duplicate" as const, file: recording.file, message }];
  });
}

/** Every disagreement between the record targets, the pending list and the fixture files. */
export function recordingProblems(input: {
  targets: RecordTargets;
  pending: readonly PendingRecording[];
  files: readonly string[];
}): RecordingProblem[] {
  const files = new Set(input.files);
  const expected = expectedRecordings(input.targets);
  const produced = new Set(expected.map(({ file }) => file));
  const perRecording = expected.flatMap((recording) => {
    const problem = problemFor(
      recording,
      input.pending.find((entry) => sameTarget(entry, recording)),
      files,
    );
    return problem ? [problem] : [];
  });
  const unknownPending = input.pending
    .filter((entry) => !expected.some((recording) => sameTarget(entry, recording)))
    .map(unknownPendingProblem);
  const stale = input.files.filter((file) => !produced.has(file)).map(staleProblem);
  return [...duplicateProblems(expected), ...perRecording, ...unknownPending, ...stale];
}

/** One read the recorder makes: a target on the read server, or a login challenge under its tag. */
export interface ReadJob {
  target: string;
  tag?: string;
}

/** A write session to run whole, in order, saving the recordings of `save` only. */
export interface WriteSessionJob extends WriteSessionPlan {
  save: WriteTarget[];
}

/** What one `pnpm record:fixtures` run records, and each `--only` substring that matched nothing. */
export interface RecordPlan {
  reads: ReadJob[];
  sessions: WriteSessionJob[];
  unmatched: string[];
}

/** The targets whose recording name contains one of `only`, or every target when it is empty (#435). */
export function recordPlan(targets: RecordTargets, only: readonly string[]): RecordPlan {
  // a plain, case-sensitive substring test on the file name without `.json`
  const selects = (name: string): boolean => only.length === 0 || only.some((substring) => name.includes(substring));
  const open: ReadJob[] = targets.open.map((target) => ({ target }));
  const challenge = targets.tags.flatMap((tag) => targets.challenge.map((target) => ({ target, tag })));
  const allReads = [...open, ...challenge];
  const reads = allReads.filter(({ target, tag }) => selects(recordingFileName(target, tag)));
  // #435: a session is one story, so it replays whole on its fresh copy and saves the selected writes
  const sessions = writeSessions(targets.write ?? [])
    .map((session) => ({ ...session, save: session.writes.filter((write) => selects(writeRecordingName(write))) }))
    .filter(({ save }) => save.length > 0);
  const names = [
    ...allReads.map(({ target, tag }) => recordingFileName(target, tag)),
    ...(targets.write ?? []).map(writeRecordingName),
  ];
  const unmatched = only.filter((substring) => !names.some((name) => name.includes(substring)));
  return { reads, sessions, unmatched };
}

const USAGE = "usage: pnpm record:fixtures [--only <substring>]...";

/** The `--only` substrings of the recorder's arguments, or the usage line for anything else. */
export function parseRecordArgs(argv: readonly string[]): { only: string[] } | { error: string } {
  try {
    const { values } = parseArgs({ args: [...argv], options: { only: { type: "string", multiple: true } } });
    return { only: values.only ?? [] };
  } catch (error) {
    // a typo such as --onyl must not fall back to a full run that rewrites every fixture
    return { error: `${error instanceof Error ? error.message : String(error)}\n${USAGE}` };
  }
}
