// Catalog scenarios of calibre_show_book; the order is the one the catalog property takes (its first is used).
import { BOOK_TEXT_SOURCE } from "../../../src/app/ports/book-text.js";
import { FakeBookTextSource } from "../../fakes/fake-book-text-source.js";
import { oneBookShelf, MY, BOOK_42 } from "../shelves.js";
import type { Scenario } from "./scenario.js";

/** Book 42 of My_Books: a three-page PDF text, each page ending in a page break as pdftotext writes it. */
const threePages = () => {
  const page = "Fluent Python explains the data model. ".repeat(20);
  const texts = new FakeBookTextSource({ "My_Books/42": { pdf: `${page}\f${page}\f${page}\f` } });
  return [{ token: BOOK_TEXT_SOURCE, value: texts }];
};

/** Book 42's PDF is a scan: its Book text cannot be had. */
const scannedPdf = () => {
  const texts = new FakeBookTextSource();
  texts.failWith({ code: "no_text_layer", retryable: false, format: "pdf", reason: "a scan" });
  return [{ token: BOOK_TEXT_SOURCE, value: texts }];
};

export const showBookScenarios: Scenario[] = [
  {
    title: "page 2 of a three-page PDF",
    tool: "calibre_show_book",
    args: { book_id: 42, page: 2 },
    server: oneBookShelf,
    ports: threePages,
    logged: BOOK_42,
  },
  {
    title: "scanned PDF, page count unknown",
    tool: "calibre_show_book",
    args: { book_id: 42, page: 12, library_id: "My Books" },
    server: oneBookShelf,
    ports: scannedPdf,
    logged: BOOK_42,
  },
  {
    title: "page past the end",
    tool: "calibre_show_book",
    args: { book_id: 42, page: 9 },
    server: oneBookShelf,
    ports: threePages,
    logged: BOOK_42,
  },
  {
    title: "unknown id",
    tool: "calibre_show_book",
    args: { book_id: 9999 },
    server: oneBookShelf,
    ports: threePages,
    logged: { ...MY, bookIds: [9999] },
  },
];
