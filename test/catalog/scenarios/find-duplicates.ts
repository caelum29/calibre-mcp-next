// Catalog scenarios of calibre_find_duplicates; the order is the one the catalog property takes (its first is used).
import { encodeDuplicateCursor } from "../../../src/domain/curation/duplicate-cursor.js";
import { aBook } from "../../fakes/builders.js";
import { FakeContentServer } from "../../fakes/fake-content-server.js";
import { fakeSettings } from "../../helpers.js";
import { myBooks, work, unreachable, MY, NOTHING } from "../shelves.js";
import type { Scenario } from "./scenario.js";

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

// Server-issued cursor into My_Books: a call that carries one names its Library even when it fails.
const duplicateCursor = encodeDuplicateCursor({ libraryId: myBooks.id, query: "", bookIds: [], after: 301 });

export const findDuplicatesScenarios: Scenario[] = [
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
];
