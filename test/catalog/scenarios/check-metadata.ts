// Catalog scenarios of calibre_check_metadata; the order is the one the catalog property takes (its first is used).
import { encodeCheckCursor } from "../../../src/domain/curation/check-cursor.js";
import { aBook } from "../../fakes/builders.js";
import { FakeContentServer } from "../../fakes/fake-content-server.js";
import { ISBN_CHECKS } from "../../fakes/field-shelf.js";
import { fakeSettings } from "../../helpers.js";
import { myBooks, work, unreachable, MY, NOTHING } from "../shelves.js";
import type { Scenario } from "./scenario.js";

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

/** My_Books holds 2 Books no converter reads (#459): a run over them downloads nothing. */
const scanShelf = () =>
  new FakeContentServer({
    info: { libraries: [myBooks], defaultLibraryId: myBooks.id },
    books: { [myBooks.id]: [211, 212].map((id) => aBook({ id, title: `Scan ${id}`, formats: ["DJVU"] })) },
  });

// Server-issued cursor into My_Books: a call that carries one names its Library even when it fails.
const checkCursor = encodeCheckCursor({
  libraryId: myBooks.id,
  query: "",
  bookIds: [],
  checks: ["no_isbn", "isbn_invalid", "isbn_not_13"],
  offset: 2,
});

export const checkMetadataScenarios: Scenario[] = [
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
    title: "a page of no_text, with a cursor (#459)",
    tool: "calibre_check_metadata",
    args: { checks: ["no_text"], limit: 1 },
    server: scanShelf,
    logged: { ...MY, bookIds: [211] },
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
];
