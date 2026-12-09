// One or more calls per listed tool, over fakes, shared by the catalog-wide checks (channel parity,
// read-only, the property over every tool). A new tool adds its scenarios here: the checks fail for
// a listed tool that has none.
import { BOOK_TEXT_SOURCE } from "../../src/app/ports/book-text.js";
import { METADATA_READER, TEXT_EXTRACTOR } from "../../src/app/ports/converters.js";
import { LOCAL_FILES } from "../../src/app/ports/local-files.js";
import type { Settings } from "../../src/app/ports/runtime.js";
import { encodeSearchCursor } from "../../src/domain/book/search-cursor.js";
import { encodeCheckCursor } from "../../src/domain/curation/check-cursor.js";
import { encodeDuplicateCursor } from "../../src/domain/curation/duplicate-cursor.js";
import type { JsonObject } from "../../src/domain/kernel/json.js";
import { encodePassageCursor } from "../../src/domain/passages/passage-cursor.js";
import { encodeReadCursor } from "../../src/domain/reading/read-cursor.js";
import { canonicalChange } from "../../src/domain/write/bulk-update.js";
import { canonicalItemChange, type ItemChangeCall } from "../../src/domain/write/category-item-change.js";
import { callDigest, issueBinding } from "../../src/domain/write/confirmation.js";
import { aBook, aLibrary, anAnnotation } from "../fakes/builders.js";
import { FakeBookTextSource } from "../fakes/fake-book-text-source.js";
import { FakeContentServer, formatFileKey } from "../fakes/fake-content-server.js";
import { ISBN_CHECKS } from "../fakes/field-shelf.js";
import { FakeLocalFiles } from "../fakes/fake-local-files.js";
import { FakeMetadataReader } from "../fakes/fake-metadata-reader.js";
import { FakeTextExtractor } from "../fakes/fake-text-extractor.js";
import { CLOCK_NOW, fakeSettings } from "../helpers.js";
import { FakeSigner } from "../fakes/fake-signer.js";
import { FakeBookViewer } from "../fakes/fake-book-viewer.js";
import { BOOK_VIEWER } from "../../src/app/ports/runtime.js";
import { issueWidgetHandle } from "../../src/domain/widget/widget-handle.js";

export interface Scenario {
  title: string;
  tool: string;
  args: JsonObject;
  server: () => FakeContentServer;
  settings?: Settings;
  /** Other ports' fakes by DI token, such as the Book text source of a tool that reads inside a Book. */
  ports?: () => { token: symbol; value: object }[];
  /** What the call's `tool call` line names: the Library ID the tool resolved and the Book ids it acted on (#120). */
  logged: { libraryId?: string; bookIds?: (number | string)[] };
}

const myBooks = aLibrary({ id: "My_Books", name: "My Books" });
const work = aLibrary({ id: "Work", name: "Work" });

const twoLibraries = (defaultLibraryId = myBooks.id) =>
  new FakeContentServer({
    info: { libraries: [myBooks, work], defaultLibraryId },
    ftsLibraryIds: [myBooks.id],
    bookCounts: { [myBooks.id]: 3000, [work.id]: 40 },
  });

const unreachable = () => {
  const server = twoLibraries();
  server.failWith({ code: "unreachable", retryable: true, url: fakeSettings.serverUrl });
  return server;
};

const slowCount = () => {
  const server = twoLibraries("Old_Library");
  server.failBookCountWith(work.id, { code: "timeout", retryable: true, url: fakeSettings.serverUrl, attempts: 3 });
  return server;
};

/** My_Books with Custom columns, one with a Description (#399); Work's could not be read. */
const customColumns = () => {
  const server = new FakeContentServer({
    info: { libraries: [myBooks, work], defaultLibraryId: myBooks.id },
    bookCounts: { [myBooks.id]: 3000, [work.id]: 40 },
    customColumns: {
      [myBooks.id]: [
        { key: "#progress", datatype: "int", name: "Progress", description: "Pages read so far" },
        { key: "#read", datatype: "datetime", name: "Read" },
      ],
    },
  });
  server.failCustomColumnsWith(work.id, { code: "timeout", retryable: true, url: fakeSettings.serverUrl, attempts: 3 });
  return server;
};

/** Book ids 101 up to 101 + count - 1, as pythonShelf numbers its Books. */
const shelfIds = (count: number): number[] => Array.from({ length: count }, (_, i) => 101 + i);

/** My_Books holds 30 Books (ids 101 to 130), 25 of them tagged python. */
const pythonShelf = () => {
  const books = Array.from({ length: 30 }, (_, i) =>
    aBook({ id: 101 + i, title: `Book number ${i + 1}`, authors: ["A. Author"] }),
  );
  return new FakeContentServer({
    info: { libraries: [myBooks, work], defaultLibraryId: myBooks.id },
    books: { [myBooks.id]: books },
    matches: { [myBooks.id]: { 'tags:"python"': books.slice(0, 25).map((b) => b.id) } },
  });
};

/** My_Books holds 5 Books (ids 201 to 205) with every ISBN case: ISBN-10, none, a bad checksum, ISBN-13 (#456). */
const isbnShelf = () => {
  const isbns = ["0132350882", undefined, "0132350883", "9780132350884", undefined];
  const books = isbns.map((isbn, i) =>
    aBook({ id: 201 + i, title: `ISBN case ${i + 1}`, identifiers: isbn === undefined ? {} : { isbn } }),
  );
  return new FakeContentServer({
    info: { libraries: [myBooks, work], defaultLibraryId: myBooks.id },
    books: { [myBooks.id]: books },
    matches: { [myBooks.id]: { 'tags:"python"': [201, 202] } },
  });
};

/**
 * My_Books holds two Duplicate pairs (#490): Books 301 and 302 (one ISBN, the other none), and 303
 * and 304 in two languages; Book 305 has no Duplicate.
 */
const duplicateShelf = () => {
  const go = { title: "Go", authors: ["A"], published: "2019-06-01T00:00:00+00:00" };
  const books = [
    aBook({ id: 301, ...go, formats: ["EPUB", "PDF"], identifiers: { isbn: "9780132350884" } }),
    aBook({ id: 302, ...go }),
    aBook({ id: 303, title: "Candide", authors: ["Voltaire"], languages: ["fra"] }),
    aBook({ id: 304, title: "Candide", authors: ["Voltaire"], languages: [] }),
    aBook({ id: 305, title: "Dune", authors: ["Frank Herbert"] }),
  ];
  return new FakeContentServer({
    info: { libraries: [myBooks, work], defaultLibraryId: myBooks.id },
    books: { [myBooks.id]: books },
    matches: { [myBooks.id]: { 'tags:"go"': [302] } },
  });
};

/** My_Books holds Book 201, whose EPUB prints an ISBN, and Book 202, whose EPUB prints none (#460). */
const isbnTextShelf = () =>
  new FakeContentServer({
    info: { libraries: [myBooks, work], defaultLibraryId: myBooks.id },
    books: { [myBooks.id]: [aBook({ id: 201, title: "Printed ISBN" }), aBook({ id: 202, title: "No ISBN printed" })] },
    files: {
      [formatFileKey(myBooks.id, 201, "epub")]: new TextEncoder().encode("First edition. ISBN 978-0-306-40615-7"),
      [formatFileKey(myBooks.id, 202, "epub")]: new TextEncoder().encode("A book with no number."),
    },
  });

const isbnTextPorts = () => [{ token: TEXT_EXTRACTOR, value: new FakeTextExtractor() }];

/** My_Books holds one Book with every Field set, two Formats and two custom columns. */
const detailedBook = aBook({
  id: 42,
  uuid: "0d6f0a3e-8a0e-4c1b-9a37-1f2e3d4c5b6a",
  title: "Fluent Python",
  authors: ["Luciano Ramalho"],
  formats: ["EPUB", "PDF"],
  series: { name: "Python in depth", index: 2.5 },
  tags: ["python", "programming"],
  rating: 4.5,
  comments: "<p>About Python</p>",
  identifiers: { isbn: "9781492056355", google: "abc" },
  languages: ["eng", "ukr"],
  publisher: "O'Reilly",
  published: "2022-04-01T00:00:00+00:00",
  customFields: [
    { key: "#shelf", name: "Shelf", datatype: "text", value: "Desk" },
    { key: "#pages", name: "Pages", datatype: "int", value: 1012 },
    { key: "#genres", name: "Genres", datatype: "text", value: ["Programming", "Reference"] },
  ],
});

const oneBookShelf = () =>
  new FakeContentServer({
    info: { libraries: [myBooks, work], defaultLibraryId: myBooks.id },
    books: { [myBooks.id]: [detailedBook] },
    matches: { [myBooks.id]: { [`uuid:"=${detailedBook.uuid}"`]: [42] } },
  });

/** The Confirmation of a Preview of removing Book 42 from My_Books, as the connection's fake Signer signs it. */
const removalConfirmation = issueBinding(
  new FakeSigner(),
  {
    purpose: "remove_books",
    shape: "books",
    libraryId: myBooks.id,
    call: callDigest(new FakeSigner(), { ids: [42] }),
    books: [{ id: 42, lastModified: detailedBook.lastModified }],
  },
  CLOCK_NOW,
).token;

/** The change both update_books Confirmations below confirm. */
const toCheck = canonicalChange({ renameTags: [], addTags: ["to-check"], removeTags: [] });

/** The Confirmation of a Preview of adding to-check to Book 42 of My_Books (calibre_update_books, #243). */
const tagConfirmation = issueBinding(
  new FakeSigner(),
  {
    purpose: "update_books",
    shape: "books",
    libraryId: myBooks.id,
    call: callDigest(new FakeSigner(), { ids: [42], change: toCheck }),
    books: [{ id: 42, lastModified: detailedBook.lastModified }],
  },
  CLOCK_NOW,
).token;

/** The Confirmation of a Preview of `change` on Book 42 of My_Books alone (#240). */
const itemConfirmation = (change: ItemChangeCall) =>
  issueBinding(
    new FakeSigner(),
    {
      purpose: change.action === "rename" ? "rename_category_item" : "remove_category_item",
      shape: "carriers",
      libraryId: myBooks.id,
      call: callDigest(new FakeSigner(), { change: canonicalItemChange(change) }),
      bookIds: [42],
    },
    CLOCK_NOW,
  ).token;

/** The search that finds Book 42 of My_Books. */
const BOOK_42_QUERY = `uuid:"=${detailedBook.uuid}"`;

/** The Confirmation of a Preview of adding to-check to the Books BOOK_42_QUERY finds (calibre_update_books, #244). */
const searchTagConfirmation = issueBinding(
  new FakeSigner(),
  {
    purpose: "update_books",
    shape: "search",
    libraryId: myBooks.id,
    call: callDigest(new FakeSigner(), { query: BOOK_42_QUERY, change: toCheck }),
    books: [{ id: 42, lastModified: detailedBook.lastModified }],
  },
  CLOCK_NOW,
).token;

/** My_Books holds Book 42; a search by its title words finds it (calibre_add_books, #33). */
const addShelf = () =>
  new FakeContentServer({
    info: { libraries: [myBooks, work], defaultLibraryId: myBooks.id },
    books: { [myBooks.id]: [aBook({ id: 42, title: "Fluent Python", authors: ["Luciano Ramalho"] })] },
    matches: { [myBooks.id]: { 'title:"Fluent Python"': [42] } },
  });

/** Files under the add root /books, read by fake converters: one duplicate of Book 42, one new. */
const addFiles = () => [
  {
    token: LOCAL_FILES,
    value: new FakeLocalFiles({
      roots: ["/books"],
      files: { "/books/fluent-python.epub": "Fluent Python", "/books/learning-go.pdf": "ISBN 978-0-306-40615-7" },
    }),
  },
  { token: TEXT_EXTRACTOR, value: new FakeTextExtractor() },
  { token: METADATA_READER, value: new FakeMetadataReader() },
];

/** My_Books holds three Annotations of Book 8 and a removed one; irony finds two of them. */
const annotatedShelf = (writes: "allowed" | "refused" = "allowed") =>
  new FakeContentServer({
    info: { libraries: [myBooks, work], defaultLibraryId: myBooks.id },
    writeAccess:
      writes === "refused"
        ? { access: "refused", reason: "Anonymous users are not allowed to make changes" }
        : { access: "allowed" },
    annotations: {
      [myBooks.id]: [
        anAnnotation({ id: 6, bookId: 8, bookTitle: "Pride and Prejudice", madeBy: { reader: "web", user: "reader" } }),
        anAnnotation({ id: 1, bookId: 8, bookTitle: "Pride and Prejudice", type: "bookmark", note: null, chapter: [] }),
        { id: 4, bookId: 8, removed: true },
        anAnnotation({ id: 2, bookId: 8, bookTitle: "Pride and Prejudice", chapter: ["Part One", "Chapter I."] }),
      ],
    },
    annotationSearches: { [myBooks.id]: { irony: [6, 2] } },
  });

/** My_Books holds Notes on an author and two tags, and an author without one; intro finds two. */
const notedShelf = (writes: "allowed" | "refused" = "allowed") =>
  new FakeContentServer({
    info: { libraries: [myBooks, work], defaultLibraryId: myBooks.id },
    writeAccess:
      writes === "refused"
        ? { access: "refused", reason: "Anonymous users are not allowed to make changes" }
        : { access: "allowed" },
    notes: {
      [myBooks.id]: [
        { category: "authors", item: "Jane Austen", text: "A good first author for Regency England." },
        { category: "tags", item: "Rust", text: "A good intro to Rust ownership.", excerpt: "…intro to Rust…" },
        { category: "authors", item: "Steve Klabnik", text: "Wrote the intro book on Rust." },
        { category: "authors", item: "Charles Dickens", text: "" },
      ],
    },
  });

/** My_Books has full-text search on and two Books whose text matches darcy; Work has it off. */
const darcyShelf = () =>
  new FakeContentServer({
    info: { libraries: [myBooks, work], defaultLibraryId: myBooks.id },
    ftsLibraryIds: [myBooks.id],
    books: { [myBooks.id]: [aBook({ id: 8, title: "Pride and Prejudice", authors: ["Jane Austen"] }), detailedBook] },
    fullText: {
      [myBooks.id]: {
        darcy: {
          bookIds: [8, 42],
          snippets: { 8: ["…Between him and \u001cDarcy\u001e there was a very steady friendship…"], 42: [] },
        },
      },
    },
    ftsIndexing: { left: 3, total: 120 },
  });

/** Book 42 of My_Books has a 30,000-character PDF text. */
const bookTexts = () => {
  const texts = new FakeBookTextSource({
    "My_Books/42": { pdf: "Fluent Python. ".repeat(2000) },
  });
  return [{ token: BOOK_TEXT_SOURCE, value: texts }];
};

/** Every Book text fails: the PDF is encrypted. The use-case stamps the Library it resolved (#138). */
const lockedText = () => {
  const texts = new FakeBookTextSource({});
  texts.failWith({ code: "file_encrypted", retryable: false, format: "pdf" });
  return [{ token: BOOK_TEXT_SOURCE, value: texts }];
};

/** Every Book text fails: pdftotext is not installed, a Server fault after the Library is resolved. */
const noConverter = () => {
  const texts = new FakeBookTextSource({});
  texts.failWith({ code: "converter_missing", retryable: false, format: "pdf", converter: "pdftotext" });
  return [{ token: BOOK_TEXT_SOURCE, value: texts }];
};

/** Book 42 of My_Books: a three-page PDF text whose outline names two chapters. */
const outlinedBook = () => {
  const page = "Fluent Python explains the data model. ".repeat(40);
  const texts = new FakeBookTextSource({
    "My_Books/42": {
      pdf: {
        text: `Cover\n${page}\fData model\n${page}\fSequences\n${page}`,
        outlineSources: {
          pdfOutline: [
            { title: "Data model", page: 2, level: 1 },
            { title: "Sequences", page: 3, level: 1 },
          ],
        },
      },
    },
  });
  return [{ token: BOOK_TEXT_SOURCE, value: texts }];
};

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

/** Book 42's text has no outline source and no chapter headings. */
const flatBook = () => [
  { token: BOOK_TEXT_SOURCE, value: new FakeBookTextSource({ "My_Books/42": { pdf: "Plain text, no headings." } }) },
];

const MY = { libraryId: myBooks.id };
const BOOK_42 = { ...MY, bookIds: [42] };
const NOTHING = {};

// Server-issued cursors into My_Books: a call that carries one names its Library even when it fails.
const findCursor = encodeSearchCursor({ libraryId: myBooks.id, query: 'tags:"python"', offset: 10, sort: "title" });
const checkCursor = encodeCheckCursor({
  libraryId: myBooks.id,
  query: "",
  bookIds: [],
  checks: ["no_isbn", "isbn_invalid", "isbn_not_13"],
  offset: 2,
});
const duplicateCursor = encodeDuplicateCursor({ libraryId: myBooks.id, query: "", bookIds: [], after: 301 });
const readCursor = encodeReadCursor({
  libraryId: myBooks.id,
  bookId: 42,
  format: "pdf",
  textLength: 30_000,
  offset: 8000,
});
const passageCursor = encodePassageCursor({
  libraryId: myBooks.id,
  bookId: 42,
  format: "pdf",
  mode: "literal",
  query: "fluent python",
  textLength: 30_000,
  next: 3,
});

/** A write tool is listed only with the Write gate on (ADR-0009). */
const WRITES_ON: Settings = { ...fakeSettings, writeEnabled: true };

export const SCENARIOS: Scenario[] = [
  { title: "two Libraries", tool: "calibre_status", args: {}, server: twoLibraries, logged: NOTHING },
  {
    title: "basic login over a network, writes on",
    tool: "calibre_status",
    args: {},
    server: () => new FakeContentServer({ info: { authScheme: "basic" } }),
    settings: { ...fakeSettings, serverUrl: "http://calibre.lan:8080", writeEnabled: true },
    logged: NOTHING,
  },
  // #223: the Write access probe is a POST, sent on the read port, never a write port
  {
    title: "Calibre refuses writes, writes on",
    tool: "calibre_status",
    args: {},
    server: () =>
      new FakeContentServer({
        writeAccess: { access: "refused", reason: "Anonymous users are not allowed to make changes" },
      }),
    settings: WRITES_ON,
    logged: NOTHING,
  },
  { title: "Content Server unreachable", tool: "calibre_status", args: {}, server: unreachable, logged: NOTHING },
  { title: "two Libraries", tool: "calibre_list_libraries", args: {}, server: twoLibraries, logged: NOTHING },
  {
    title: "Custom columns, one Library's unknown",
    tool: "calibre_list_libraries",
    args: {},
    server: customColumns,
    logged: NOTHING,
  },
  {
    title: "unlisted default, one count failed",
    tool: "calibre_list_libraries",
    args: {},
    server: slowCount,
    logged: NOTHING,
  },
  {
    title: "Content Server unreachable",
    tool: "calibre_list_libraries",
    args: {},
    server: unreachable,
    logged: NOTHING,
  },
  {
    title: "a page with a cursor",
    tool: "calibre_find_books",
    args: { query: 'tags:"python"', limit: 10 },
    server: pythonShelf,
    logged: { ...MY, bookIds: shelfIds(10) },
  },
  {
    title: "every Book, last page",
    tool: "calibre_find_books",
    args: { library_id: "My Books", limit: 50 },
    server: pythonShelf,
    // The line keeps the first 20 items of an array (log-record.ts).
    logged: { ...MY, bookIds: [...shelfIds(20), "…(+10 items)"] },
  },
  {
    title: "count only",
    tool: "calibre_find_books",
    args: { query: 'tags:"python"', limit: 0 },
    server: pythonShelf,
    logged: MY,
  },
  { title: "no match", tool: "calibre_find_books", args: { query: "title:nothing" }, server: pythonShelf, logged: MY },
  {
    title: "unknown Library",
    tool: "calibre_find_books",
    args: { library_id: "Nope" },
    server: pythonShelf,
    logged: NOTHING,
  },
  { title: "Content Server unreachable", tool: "calibre_find_books", args: {}, server: unreachable, logged: NOTHING },
  {
    title: "cursor from another search",
    tool: "calibre_find_books",
    args: { cursor: findCursor, query: "title:other" },
    server: pythonShelf,
    logged: NOTHING,
  },
  {
    title: "Content Server unreachable, next page",
    tool: "calibre_find_books",
    args: { cursor: findCursor },
    server: unreachable,
    logged: MY,
  },
  {
    title: "newest added first",
    tool: "calibre_find_books",
    args: { sort: "newest", limit: 5 },
    server: pythonShelf,
    logged: { ...MY, bookIds: shelfIds(5) },
  },
  {
    title: "cursor of the list by title, reused with sort newest",
    tool: "calibre_find_books",
    args: { cursor: findCursor, sort: "newest" },
    server: pythonShelf,
    logged: NOTHING,
  },
  {
    title: "a page with a cursor, writes off",
    tool: "calibre_check_metadata",
    args: { limit: 2, checks: ISBN_CHECKS },
    server: isbnShelf,
    logged: { ...MY, bookIds: [202, 205] },
  },
  {
    title: "the ISBN-10 fix, writes on",
    tool: "calibre_check_metadata",
    args: { checks: ["isbn_not_13"] },
    server: isbnShelf,
    settings: { ...fakeSettings, writeEnabled: true },
    logged: { ...MY, bookIds: [201] },
  },
  {
    title: "book_ids with one no Book has",
    tool: "calibre_check_metadata",
    args: { book_ids: [203, 999], checks: ISBN_CHECKS },
    server: isbnShelf,
    logged: { ...MY, bookIds: [203] },
  },
  {
    title: "a query",
    tool: "calibre_check_metadata",
    args: { query: 'tags:"python"', library_id: "My Books", checks: ISBN_CHECKS },
    server: isbnShelf,
    logged: { ...MY, bookIds: [202, 201] },
  },
  {
    title: "the next page",
    tool: "calibre_check_metadata",
    args: { cursor: checkCursor },
    server: isbnShelf,
    logged: { ...MY, bookIds: [203, 201] },
  },
  {
    title: "both query and book_ids",
    tool: "calibre_check_metadata",
    args: { query: "tags:x", book_ids: [201] },
    server: isbnShelf,
    logged: { bookIds: [201] },
  },
  {
    title: "cursor from another run",
    tool: "calibre_check_metadata",
    args: { cursor: checkCursor, checks: ["no_isbn"] },
    server: isbnShelf,
    logged: NOTHING,
  },
  {
    title: "unknown Library",
    tool: "calibre_check_metadata",
    args: { library_id: "Nope" },
    server: isbnShelf,
    logged: NOTHING,
  },
  {
    title: "Content Server unreachable",
    tool: "calibre_check_metadata",
    args: {},
    server: unreachable,
    logged: NOTHING,
  },
  {
    title: "a page with a cursor, writes off",
    tool: "calibre_find_duplicates",
    args: { limit: 1 },
    server: duplicateShelf,
    logged: { ...MY, bookIds: [301, 302] },
  },
  {
    title: "every group, writes on",
    tool: "calibre_find_duplicates",
    args: {},
    server: duplicateShelf,
    settings: { ...fakeSettings, writeEnabled: true },
    logged: { ...MY, bookIds: [301, 302, 303, 304] },
  },
  {
    title: "book_ids with one no Book has",
    tool: "calibre_find_duplicates",
    args: { book_ids: [304, 999] },
    server: duplicateShelf,
    logged: { ...MY, bookIds: [303, 304] },
  },
  {
    title: "a query",
    tool: "calibre_find_duplicates",
    args: { query: 'tags:"go"', library_id: "My Books" },
    server: duplicateShelf,
    logged: { ...MY, bookIds: [301, 302] },
  },
  {
    title: "a Book with no Duplicate",
    tool: "calibre_find_duplicates",
    args: { book_ids: [305] },
    server: duplicateShelf,
    logged: MY,
  },
  {
    title: "the next page",
    tool: "calibre_find_duplicates",
    args: { cursor: duplicateCursor },
    server: duplicateShelf,
    logged: { ...MY, bookIds: [303, 304] },
  },
  {
    title: "both query and book_ids",
    tool: "calibre_find_duplicates",
    args: { query: "tags:x", book_ids: [301] },
    server: duplicateShelf,
    logged: { bookIds: [301] },
  },
  {
    title: "cursor from another run",
    tool: "calibre_find_duplicates",
    args: { cursor: duplicateCursor, query: 'tags:"go"' },
    server: duplicateShelf,
    logged: NOTHING,
  },
  {
    title: "unknown Library",
    tool: "calibre_find_duplicates",
    args: { library_id: "Nope" },
    server: duplicateShelf,
    logged: NOTHING,
  },
  {
    title: "Content Server unreachable",
    tool: "calibre_find_duplicates",
    args: {},
    server: unreachable,
    logged: NOTHING,
  },
  {
    title: "an ISBN printed in the text, writes off",
    tool: "calibre_find_isbn",
    args: { book_id: 201 },
    server: isbnTextShelf,
    ports: isbnTextPorts,
    logged: { ...MY, bookIds: [201] },
  },
  {
    title: "no ISBN in the text, writes on",
    tool: "calibre_find_isbn",
    args: { book_id: 202 },
    server: isbnTextShelf,
    ports: isbnTextPorts,
    settings: { ...fakeSettings, writeEnabled: true },
    logged: { ...MY, bookIds: [202] },
  },
  {
    title: "unknown id",
    tool: "calibre_find_isbn",
    args: { book_id: 9999 },
    server: isbnTextShelf,
    ports: isbnTextPorts,
    logged: { ...MY, bookIds: [9999] },
  },
  {
    title: "unknown Library",
    tool: "calibre_find_isbn",
    args: { book_id: 201, library_id: "Nope" },
    server: isbnTextShelf,
    ports: isbnTextPorts,
    logged: { bookIds: [201] },
  },
  { title: "every Field set", tool: "calibre_get_book", args: { book_id: 42 }, server: oneBookShelf, logged: BOOK_42 },
  {
    title: "by uuid",
    tool: "calibre_get_book",
    args: { book_id: `uuid:${detailedBook.uuid}` },
    server: oneBookShelf,
    logged: BOOK_42,
  },
  {
    title: "unknown id",
    tool: "calibre_get_book",
    args: { book_id: 9999 },
    server: oneBookShelf,
    logged: { ...MY, bookIds: [9999] },
  },
  {
    title: "unknown uuid",
    tool: "calibre_get_book",
    args: { book_id: "uuid:7daa1264-a587-4de8-9f94-0939b63d9890" },
    server: oneBookShelf,
    logged: MY,
  },
  {
    title: "unknown Library",
    tool: "calibre_get_book",
    args: { book_id: 42, library_id: "Nope" },
    server: oneBookShelf,
    logged: { bookIds: [42] },
  },
  {
    title: "Content Server unreachable",
    tool: "calibre_get_book",
    args: { book_id: 42 },
    server: unreachable,
    logged: { bookIds: [42] },
  },
  {
    title: "two hits",
    tool: "calibre_search_full_text",
    args: { query: "darcy" },
    server: darcyShelf,
    logged: { ...MY, bookIds: [8, 42] },
  },
  {
    title: "best one of two",
    tool: "calibre_search_full_text",
    args: { query: "darcy", limit: 1 },
    server: darcyShelf,
    logged: { ...MY, bookIds: [8] },
  },
  { title: "no match", tool: "calibre_search_full_text", args: { query: "zzzz" }, server: darcyShelf, logged: MY },
  {
    title: "no match within a Search expression",
    tool: "calibre_search_full_text",
    args: { query: "darcy", within: "tags:cooking" },
    server: darcyShelf,
    logged: MY,
  },
  {
    title: "full-text search off",
    tool: "calibre_search_full_text",
    args: { query: "darcy", library_id: "Work" },
    server: darcyShelf,
    logged: { libraryId: work.id },
  },
  {
    title: "Content Server unreachable",
    tool: "calibre_search_full_text",
    args: { query: "darcy" },
    server: unreachable,
    logged: NOTHING,
  },
  {
    title: "one Book's Annotations",
    tool: "calibre_search_annotations",
    args: { book_id: 8 },
    server: annotatedShelf,
    logged: { ...MY, bookIds: [8] },
  },
  {
    title: "text search",
    tool: "calibre_search_annotations",
    args: { query: "irony" },
    server: annotatedShelf,
    logged: { ...MY, bookIds: [8] },
  },
  {
    title: "bookmarks only, first page",
    tool: "calibre_search_annotations",
    args: { book_id: 8, type: "bookmark", limit: 1 },
    server: annotatedShelf,
    logged: { ...MY, bookIds: [8] },
  },
  {
    title: "no match",
    tool: "calibre_search_annotations",
    args: { query: "zzzz" },
    server: annotatedShelf,
    logged: MY,
  },
  {
    title: "neither query nor book_id",
    tool: "calibre_search_annotations",
    args: {},
    server: annotatedShelf,
    logged: NOTHING,
  },
  {
    title: "Content Server refuses writes",
    tool: "calibre_search_annotations",
    args: { book_id: 8 },
    server: () => annotatedShelf("refused"),
    logged: { ...MY, bookIds: [8] },
  },
  {
    title: "Content Server unreachable",
    tool: "calibre_search_annotations",
    args: { query: "irony" },
    server: unreachable,
    logged: NOTHING,
  },
  {
    title: "text search",
    tool: "calibre_search_notes",
    args: { query: "intro" },
    server: notedShelf,
    logged: MY,
  },
  {
    title: "first page of a search",
    tool: "calibre_search_notes",
    args: { query: "intro", limit: 1 },
    server: notedShelf,
    logged: MY,
  },
  {
    title: "one item's whole Note, without write access",
    tool: "calibre_search_notes",
    args: { category: "authors", item: "Jane Austen" },
    server: () => notedShelf("refused"),
    logged: MY,
  },
  {
    title: "an item without a Note",
    tool: "calibre_search_notes",
    args: { category: "authors", item: "Charles Dickens" },
    server: notedShelf,
    logged: MY,
  },
  {
    title: "no such item",
    tool: "calibre_search_notes",
    args: { category: "authors", item: "Nobody" },
    server: notedShelf,
    logged: MY,
  },
  {
    title: "no match",
    tool: "calibre_search_notes",
    args: { query: "zzzz" },
    server: notedShelf,
    logged: MY,
  },
  {
    title: "neither form",
    tool: "calibre_search_notes",
    args: {},
    server: notedShelf,
    logged: NOTHING,
  },
  {
    title: "both forms",
    tool: "calibre_search_notes",
    args: { query: "intro", category: "authors", item: "Jane Austen" },
    server: notedShelf,
    logged: NOTHING,
  },
  {
    title: "Content Server refuses writes",
    tool: "calibre_search_notes",
    args: { query: "intro" },
    server: () => notedShelf("refused"),
    logged: MY,
  },
  {
    title: "Content Server unreachable",
    tool: "calibre_search_notes",
    args: { query: "intro" },
    server: unreachable,
    logged: NOTHING,
  },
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
  {
    title: "first window",
    tool: "calibre_read_book",
    args: { book_id: 42 },
    server: twoLibraries,
    ports: bookTexts,
    logged: BOOK_42,
  },
  {
    title: "from an offset, last window",
    tool: "calibre_read_book",
    args: { book_id: 42, offset: 25_000, max_chars: 8000 },
    server: twoLibraries,
    ports: bookTexts,
    logged: BOOK_42,
  },
  {
    title: "unknown id",
    tool: "calibre_read_book",
    args: { book_id: 9999 },
    server: twoLibraries,
    ports: bookTexts,
    logged: { ...MY, bookIds: [9999] },
  },
  {
    title: "hand-made cursor",
    tool: "calibre_read_book",
    args: { book_id: 42, cursor: "x" },
    server: twoLibraries,
    ports: bookTexts,
    logged: { bookIds: [42] },
  },
  {
    title: "Content Server unreachable, next window",
    tool: "calibre_read_book",
    args: { book_id: 42, cursor: readCursor },
    server: unreachable,
    ports: bookTexts,
    logged: BOOK_42,
  },
  {
    title: "encrypted Format",
    tool: "calibre_read_book",
    args: { book_id: 42 },
    server: twoLibraries,
    ports: lockedText,
    logged: BOOK_42,
  },
  {
    title: "converter missing, Library by display name",
    tool: "calibre_read_book",
    args: { book_id: 42, library_id: "My Books" },
    server: twoLibraries,
    ports: noConverter,
    logged: BOOK_42,
  },
  {
    title: "Passages",
    tool: "calibre_search_in_book",
    args: { book_id: 42, query: "fluent python", limit: 3 },
    server: twoLibraries,
    ports: bookTexts,
    logged: BOOK_42,
  },
  {
    title: "next page",
    tool: "calibre_search_in_book",
    args: { book_id: 42, query: "fluent python", limit: 3, cursor: passageCursor },
    server: twoLibraries,
    ports: bookTexts,
    logged: BOOK_42,
  },
  {
    title: "next page, Content Server down",
    tool: "calibre_search_in_book",
    args: { book_id: 42, query: "fluent python", cursor: passageCursor },
    server: unreachable,
    ports: bookTexts,
    logged: BOOK_42,
  },
  {
    title: "cursor from another query",
    tool: "calibre_search_in_book",
    args: { book_id: 42, query: "python", cursor: passageCursor },
    server: twoLibraries,
    ports: bookTexts,
    logged: { bookIds: [42] },
  },
  {
    title: "no match",
    tool: "calibre_search_in_book",
    args: { book_id: 42, query: "kafka" },
    server: twoLibraries,
    ports: bookTexts,
    logged: BOOK_42,
  },
  {
    title: "regex",
    tool: "calibre_search_in_book",
    args: { book_id: 42, query: String.raw`flu\w+`, mode: "regex", limit: 2 },
    server: twoLibraries,
    ports: bookTexts,
    logged: BOOK_42,
  },
  {
    title: "nested regex",
    tool: "calibre_search_in_book",
    args: { book_id: 42, query: "(a+)+", mode: "regex" },
    server: twoLibraries,
    ports: bookTexts,
    logged: { bookIds: [42] },
  },
  {
    title: "unknown id",
    tool: "calibre_search_in_book",
    args: { book_id: 9999, query: "x" },
    server: twoLibraries,
    ports: bookTexts,
    logged: { ...MY, bookIds: [9999] },
  },
  {
    title: "encrypted Format",
    tool: "calibre_search_in_book",
    args: { book_id: 42, query: "x" },
    server: twoLibraries,
    ports: lockedText,
    logged: BOOK_42,
  },
  {
    title: "PDF outline",
    tool: "calibre_get_book_outline",
    args: { book_id: 42 },
    server: oneBookShelf,
    ports: outlinedBook,
    logged: BOOK_42,
  },
  {
    title: "top level only",
    tool: "calibre_get_book_outline",
    args: { book_id: 42, max_level: 1 },
    server: oneBookShelf,
    ports: outlinedBook,
    logged: BOOK_42,
  },
  {
    title: "no outline",
    tool: "calibre_get_book_outline",
    args: { book_id: 42 },
    server: oneBookShelf,
    ports: flatBook,
    logged: BOOK_42,
  },
  {
    title: "unknown id",
    tool: "calibre_get_book_outline",
    args: { book_id: 9999 },
    server: oneBookShelf,
    ports: outlinedBook,
    logged: { ...MY, bookIds: [9999] },
  },
  {
    title: "encrypted Format",
    tool: "calibre_get_book_outline",
    args: { book_id: 42 },
    server: oneBookShelf,
    ports: lockedText,
    logged: BOOK_42,
  },
  {
    title: "a duplicate, a new file fixed after upload, and a path outside the add roots",
    tool: "calibre_add_books",
    settings: WRITES_ON,
    args: {
      paths: ["/books/fluent-python.epub", "/books/learning-go.pdf", "/etc/passwd"],
      library_id: "My_Books",
    },
    server: addShelf,
    ports: addFiles,
    logged: { ...MY, bookIds: [43] },
  },
  {
    title: "a duplicate added anyway",
    tool: "calibre_add_books",
    settings: WRITES_ON,
    args: { paths: ["/books/fluent-python.epub"], library_id: "My_Books", allow_duplicate: true },
    server: addShelf,
    ports: addFiles,
    logged: { ...MY, bookIds: [43] },
  },
  {
    title: "no Library named while two are served",
    tool: "calibre_add_books",
    settings: WRITES_ON,
    args: { paths: ["/books/learning-go.pdf"] },
    server: addShelf,
    ports: addFiles,
    logged: {},
  },
  {
    title: "tags, identifiers and a custom column",
    tool: "calibre_update_book",
    settings: WRITES_ON,
    args: {
      book_id: 42,
      library_id: "My_Books",
      tags: ["python"],
      identifiers: { isbn: "9781492056356" },
      custom_fields: { "#shelf": "Attic" },
    },
    server: oneBookShelf,
    logged: BOOK_42,
  },
  {
    title: "a write whose answer was lost, confirmed by re-read",
    tool: "calibre_update_book",
    settings: WRITES_ON,
    args: { book_id: 42, library_id: "My_Books", rating: 5 },
    server: () => {
      const server = oneBookShelf();
      server.failNext(
        "setFields",
        { code: "write_unconfirmed", retryable: false, url: fakeSettings.serverUrl },
        { afterApplying: true },
      );
      return server;
    },
    logged: BOOK_42,
  },
  {
    title: "no Library named while two are served",
    tool: "calibre_update_book",
    settings: WRITES_ON,
    args: { book_id: 42, tags: ["python"] },
    server: oneBookShelf,
    logged: { bookIds: [42] },
  },
  {
    title: "unknown id",
    tool: "calibre_update_book",
    settings: WRITES_ON,
    args: { book_id: 9999, library_id: "My_Books", tags: ["python"] },
    server: oneBookShelf,
    logged: { ...MY, bookIds: [9999] },
  },
  {
    title: "an in-band Preview, one id not found",
    tool: "calibre_remove_books",
    settings: WRITES_ON,
    args: { book_ids: [42, 9999], library_id: "My_Books" },
    server: oneBookShelf,
    logged: BOOK_42,
  },
  {
    title: "confirmed in-band",
    tool: "calibre_remove_books",
    settings: WRITES_ON,
    args: { book_ids: [42], confirmation: removalConfirmation },
    server: oneBookShelf,
    logged: BOOK_42,
  },
  {
    title: "a confirmation this server did not issue",
    tool: "calibre_remove_books",
    settings: WRITES_ON,
    args: { book_ids: [42], library_id: "My_Books", confirmation: "eyJ2IjoxfQ.forged" },
    server: oneBookShelf,
    logged: { bookIds: [42] },
  },
  {
    title: "no id is a Book",
    tool: "calibre_remove_books",
    settings: WRITES_ON,
    args: { book_ids: [9999], library_id: "My_Books" },
    server: oneBookShelf,
    logged: { ...MY, bookIds: [9999] },
  },
  {
    title: "an in-band Preview of a renamed tag",
    tool: "calibre_rename_category_item",
    settings: WRITES_ON,
    args: { field: "tags", item: "Python", new_name: "Python 3", library_id: "My_Books" },
    server: oneBookShelf,
    logged: BOOK_42,
  },
  {
    title: "a merge confirmed in-band",
    tool: "calibre_rename_category_item",
    settings: WRITES_ON,
    args: {
      field: "tags",
      item: "python",
      new_name: "programming",
      confirmation: itemConfirmation({ action: "rename", field: "tags", item: "python", newName: "programming" }),
    },
    server: oneBookShelf,
    logged: BOOK_42,
  },
  {
    title: "the name the item has already",
    tool: "calibre_rename_category_item",
    settings: WRITES_ON,
    args: { field: "publisher", item: "o'reilly", new_name: "O'Reilly", library_id: "My_Books" },
    server: oneBookShelf,
    logged: MY,
  },
  {
    title: "a Field it does not support",
    tool: "calibre_rename_category_item",
    settings: WRITES_ON,
    args: { field: "rating", item: "5", new_name: "4", library_id: "My_Books" },
    server: oneBookShelf,
    logged: MY,
  },
  {
    title: "an in-band Preview of a removed custom column value",
    tool: "calibre_remove_category_item",
    settings: WRITES_ON,
    args: { field: "#shelf", item: "desk", library_id: "My_Books" },
    server: oneBookShelf,
    logged: BOOK_42,
  },
  {
    title: "confirmed in-band",
    tool: "calibre_remove_category_item",
    settings: WRITES_ON,
    args: {
      field: "series",
      item: "Python in depth",
      confirmation: itemConfirmation({ action: "remove", field: "series", item: "Python in depth" }),
    },
    server: oneBookShelf,
    logged: BOOK_42,
  },
  {
    title: "an item no Book carries",
    tool: "calibre_remove_category_item",
    settings: WRITES_ON,
    args: { field: "tags", item: "nope", library_id: "My_Books" },
    server: oneBookShelf,
    logged: MY,
  },
  {
    title: "an in-band Preview of an added tag, one id not found",
    tool: "calibre_update_books",
    settings: WRITES_ON,
    args: { book_ids: [42, 9999], library_id: "My_Books", add_tags: ["to-check"], remove_tags: ["Python"] },
    server: oneBookShelf,
    logged: BOOK_42,
  },
  {
    title: "confirmed in-band",
    tool: "calibre_update_books",
    settings: WRITES_ON,
    args: { book_ids: [42], add_tags: ["to-check"], confirmation: tagConfirmation },
    server: oneBookShelf,
    logged: BOOK_42,
  },
  {
    title: "an in-band Preview of Fields set on many Books (#246)",
    tool: "calibre_update_books",
    settings: WRITES_ON,
    args: { book_ids: [42], library_id: "My_Books", publisher: "O'Reilly", rating: 4, pubdate: "2020" },
    server: oneBookShelf,
    logged: BOOK_42,
  },
  {
    title: "a Field one Book holds alone, refused (#246)",
    tool: "calibre_update_books",
    settings: WRITES_ON,
    args: { book_ids: [42], library_id: "My_Books", title: "X" },
    server: oneBookShelf,
    logged: { bookIds: [42] },
  },
  {
    title: "nothing to change",
    tool: "calibre_update_books",
    settings: WRITES_ON,
    args: { book_ids: [42], library_id: "My_Books", add_tags: ["PYTHON"] },
    server: oneBookShelf,
    logged: BOOK_42,
  },
  {
    title: "a change of case in rename_tags, refused (#240)",
    tool: "calibre_update_books",
    settings: WRITES_ON,
    args: { book_ids: [42], library_id: "My_Books", rename_tags: [{ from: "python", to: "Python" }] },
    server: oneBookShelf,
    logged: { bookIds: [42] },
  },
  {
    title: "an in-band Preview of the Books a query finds",
    tool: "calibre_update_books",
    settings: WRITES_ON,
    args: { query: BOOK_42_QUERY, library_id: "My_Books", add_tags: ["to-check"] },
    server: oneBookShelf,
    logged: BOOK_42,
  },
  {
    title: "a query confirmed in-band",
    tool: "calibre_update_books",
    settings: WRITES_ON,
    args: { query: BOOK_42_QUERY, add_tags: ["to-check"], confirmation: searchTagConfirmation },
    server: oneBookShelf,
    logged: BOOK_42,
  },
  {
    title: "a query that finds no Book",
    tool: "calibre_update_books",
    settings: WRITES_ON,
    args: { query: "tags:nothing", library_id: "My_Books", add_tags: ["to-check"] },
    server: oneBookShelf,
    logged: MY,
  },
  {
    title: "book_ids and query together",
    tool: "calibre_update_books",
    settings: WRITES_ON,
    args: { book_ids: [42], query: "tags:python", add_tags: ["to-check"] },
    server: oneBookShelf,
    logged: { bookIds: [42] },
  },
  // The Widgets' app-only tools (#24), with handles signed by the connection's FakeSigner.
  {
    title: "a search's handle",
    tool: "calibre_cover_board",
    args: {
      handle: issueWidgetHandle(new FakeSigner(), { libraryId: myBooks.id, bookIds: [101, 102], label: "tags:python" }),
    },
    server: pythonShelf,
    logged: { ...MY, bookIds: [101, 102] },
  },
  {
    title: "garbage handle",
    tool: "calibre_cover_board",
    args: { handle: "garbage" },
    server: pythonShelf,
    logged: NOTHING,
  },
  {
    title: "Book 42's handle",
    tool: "calibre_book_card",
    args: { handle: issueWidgetHandle(new FakeSigner(), { libraryId: myBooks.id, bookIds: [42] }) },
    server: oneBookShelf,
    logged: BOOK_42,
  },
  {
    title: "Book summaries fail",
    tool: "calibre_cover_board",
    args: { handle: issueWidgetHandle(new FakeSigner(), { libraryId: myBooks.id, bookIds: [101] }) },
    server: () => {
      const server = pythonShelf();
      server.failSummariesWith({ code: "server_error", retryable: true, url: fakeSettings.serverUrl, status: 503 });
      return server;
    },
    logged: MY,
  },
  {
    title: "handle of a deleted Book",
    tool: "calibre_book_card",
    args: { handle: issueWidgetHandle(new FakeSigner(), { libraryId: myBooks.id, bookIds: [404] }) },
    server: oneBookShelf,
    logged: MY,
  },
  {
    title: "Book 42 in its PDF",
    tool: "calibre_open_book",
    args: { book_id: 42, format: "PDF" },
    server: oneBookShelf,
    logged: BOOK_42,
  },
  {
    title: "no Calibre viewer",
    tool: "calibre_open_book",
    args: { book_id: 42 },
    server: oneBookShelf,
    ports: () => {
      const viewer = new FakeBookViewer();
      viewer.failWith("open exited with code 1");
      return [{ token: BOOK_VIEWER, value: viewer }];
    },
    logged: BOOK_42,
  },
  {
    title: "handle of a Library that is gone",
    tool: "calibre_book_card",
    args: { handle: issueWidgetHandle(new FakeSigner(), { libraryId: "Gone", bookIds: [42] }) },
    server: oneBookShelf,
    logged: NOTHING,
  },
];
