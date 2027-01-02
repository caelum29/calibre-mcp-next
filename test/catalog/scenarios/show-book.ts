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

/** Book 42's PDF text with an Outline, so a result names a section and quotes the text at an offset. */
const outlined = () => {
  const page = "Fluent Python explains the data model.\n".repeat(20);
  const pdfOutline = [
    { title: "The Python Data Model", level: 1, page: 1 },
    { title: "Data Structures", level: 1, page: 2 },
  ];
  const text = `The Python Data Model\n${page}\fData Structures\n${page}\f`;
  const texts = new FakeBookTextSource({ "My_Books/42": { pdf: { text, outlineSources: { pdfOutline } } } });
  return [{ token: BOOK_TEXT_SOURCE, value: texts }];
};

/** Book 42's PDF is a scan: its Book text cannot be had. */
const scannedPdf = () => {
  const texts = new FakeBookTextSource();
  texts.failWith({ code: "no_text_layer", retryable: false, format: "pdf", reason: "a scan" });
  return [{ token: BOOK_TEXT_SOURCE, value: texts }];
};

/** Book 42's PDF text as ebook-convert writes it: no page breaks, so its pages are unknown. */
const unpagedPdf = () => {
  const texts = new FakeBookTextSource({
    "My_Books/42": { pdf: "Fluent Python explains the data model. ".repeat(20) },
  });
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
  {
    title: "an offset, with its section and the quote there",
    tool: "calibre_show_book",
    args: { book_id: 42, offset: 30, format: "PDF" },
    server: oneBookShelf,
    ports: outlined,
    logged: BOOK_42,
  },
  {
    title: "page and offset together",
    tool: "calibre_show_book",
    args: { book_id: 42, page: 2, offset: 30 },
    server: oneBookShelf,
    ports: outlined,
    // refused before a Library is chosen
    logged: { bookIds: [42] },
  },
  {
    title: "offset past the end",
    tool: "calibre_show_book",
    args: { book_id: 42, offset: 999_999, format: "PDF" },
    server: oneBookShelf,
    ports: outlined,
    logged: BOOK_42,
  },
  {
    title: "a page of a PDF whose text has no page breaks",
    tool: "calibre_show_book",
    args: { book_id: 42, page: 12 },
    server: oneBookShelf,
    ports: unpagedPdf,
    logged: BOOK_42,
  },
  {
    title: "an offset in a PDF whose text has no page breaks",
    tool: "calibre_show_book",
    args: { book_id: 42, offset: 30, format: "PDF" },
    server: oneBookShelf,
    ports: unpagedPdf,
    logged: BOOK_42,
  },
];
