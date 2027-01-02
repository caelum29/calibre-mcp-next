// Catalog scenarios of calibre_search_in_book; the order is the one the catalog property takes (its first is used).
import { BOOK_TEXT_SOURCE } from "../../../src/app/ports/book-text.js";
import { encodePassageCursor } from "../../../src/domain/passages/passage-cursor.js";
import { FakeBookTextSource } from "../../fakes/fake-book-text-source.js";
import { myBooks, twoLibraries, unreachable, bookTexts, lockedText, MY, BOOK_42 } from "../shelves.js";
import type { Scenario } from "./scenario.js";

// Server-issued cursor into My_Books: a call that carries one names its Library even when it fails.
const passageCursor = encodePassageCursor({
  libraryId: myBooks.id,
  bookId: 42,
  format: "pdf",
  mode: "literal",
  query: "fluent python",
  textLength: 30_000,
  next: 3,
});

// Book 42 as a PDF of two pages, the second a section, so a Passage has a page and a section to say.
const placedTexts = () => {
  const text = "Fluent Python.\n\fPart I\nFluent Python again.\n\f";
  const pdfOutline = [{ title: "Part I", level: 1, page: 2 }];
  const texts = new FakeBookTextSource({ "My_Books/42": { pdf: { text, outlineSources: { pdfOutline } } } });
  return [{ token: BOOK_TEXT_SOURCE, value: texts }];
};

export const searchInBookScenarios: Scenario[] = [
  {
    title: "Passages",
    tool: "calibre_search_in_book",
    args: { book_id: 42, query: "fluent python", limit: 3 },
    server: twoLibraries,
    ports: bookTexts,
    logged: BOOK_42,
  },
  {
    title: "Passages with a page and a section",
    tool: "calibre_search_in_book",
    args: { book_id: 42, query: "fluent python" },
    server: twoLibraries,
    ports: placedTexts,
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
];
