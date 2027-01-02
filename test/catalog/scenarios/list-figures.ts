// Catalog scenarios of calibre_list_figures; the order is the one the catalog property takes (its first is used).
import { createHash } from "node:crypto";
import { BOOK_TEXT_SOURCE } from "../../../src/app/ports/book-text.js";
import { FIGURE_INVENTORY_SOURCE } from "../../../src/app/ports/figure-inventory.js";
import { encodeFigureCursor } from "../../../src/domain/figures/figure-cursor.js";
import { FakeBookTextSource } from "../../fakes/fake-book-text-source.js";
import { FakeFigureInventorySource } from "../../fakes/fake-figure-inventory-source.js";
import { BOOK_42, MY, myBooks, twoLibraries, unreachable } from "../shelves.js";
import type { Scenario } from "./scenario.js";

// Book 42 as a PDF of two pages, the second a section. Of its Figures one has a place, one has none, one no Caption text.
const TEXT = "Fluent Python.\n\fPart I\nFigure 1-1. The data model.\nFigure 1-3.\n\f";
const pdfOutline = [{ title: "Part I", level: 1, page: 2 }];
const figures = [
  { index: 0, page: 2, label: "1-1", caption: "The data model.", offset: TEXT.indexOf("Figure 1-1") },
  { index: 1, page: 2, label: "1-2", caption: "A sequence of cards." },
  { index: 4, page: 2, label: "1-3", caption: "", offset: TEXT.indexOf("Figure 1-3") },
];

const placedFigures = () => {
  const texts = new FakeBookTextSource({
    "My_Books/42": { pdf: { text: TEXT, outlineSources: { pdfOutline } } },
    "My_Books/43": { epub: "No PDF here." },
    "My_Books/44": { pdf: "No Figures here." },
  });
  const inventories = new FakeFigureInventorySource(texts, { "My_Books/42": { figures, uncaptioned: 7 } });
  return [
    { token: BOOK_TEXT_SOURCE, value: texts },
    { token: FIGURE_INVENTORY_SOURCE, value: inventories },
  ];
};

/** The Book has a PDF without text. */
const scanned = () => {
  const texts = new FakeBookTextSource({});
  texts.failWith({ code: "no_text_layer", retryable: false, format: "pdf", reason: "a scan" });
  return [
    { token: BOOK_TEXT_SOURCE, value: texts },
    { token: FIGURE_INVENTORY_SOURCE, value: new FakeFigureInventorySource(texts) },
  ];
};

// Server-issued cursor into My_Books: a call that carries one names its Library even when it fails.
const figureCursor = encodeFigureCursor({
  libraryId: myBooks.id,
  bookId: 42,
  format: "pdf",
  range: {},
  textFingerprint: createHash("sha256").update(TEXT).digest("hex"),
  next: 1,
});

export const listFiguresScenarios: Scenario[] = [
  {
    title: "Figures",
    tool: "calibre_list_figures",
    args: { book_id: 42, limit: 3 },
    server: twoLibraries,
    ports: placedFigures,
    logged: BOOK_42,
  },
  {
    title: "first page, narrowed",
    tool: "calibre_list_figures",
    args: { book_id: 42, start: 0, end: TEXT.length, limit: 1 },
    server: twoLibraries,
    ports: placedFigures,
    logged: BOOK_42,
  },
  {
    title: "next page",
    tool: "calibre_list_figures",
    args: { book_id: 42, cursor: figureCursor },
    server: twoLibraries,
    ports: placedFigures,
    logged: BOOK_42,
  },
  {
    title: "next page, Content Server down",
    tool: "calibre_list_figures",
    args: { book_id: 42, cursor: figureCursor },
    server: unreachable,
    ports: placedFigures,
    logged: BOOK_42,
  },
  {
    title: "cursor from a list of another range",
    tool: "calibre_list_figures",
    args: { book_id: 42, start: 5, cursor: figureCursor },
    server: twoLibraries,
    ports: placedFigures,
    logged: { bookIds: [42] },
  },
  {
    title: "no Figures",
    tool: "calibre_list_figures",
    args: { book_id: 44 },
    server: twoLibraries,
    ports: placedFigures,
    logged: { ...MY, bookIds: [44] },
  },
  {
    title: "end before start, refused before the Library is chosen",
    tool: "calibre_list_figures",
    args: { book_id: 42, start: 9, end: 3 },
    server: twoLibraries,
    ports: placedFigures,
    logged: { bookIds: [42] },
  },
  {
    title: "a Book without a PDF",
    tool: "calibre_list_figures",
    args: { book_id: 43 },
    server: twoLibraries,
    ports: placedFigures,
    logged: { ...MY, bookIds: [43] },
  },
  {
    title: "a scan",
    tool: "calibre_list_figures",
    args: { book_id: 42 },
    server: twoLibraries,
    ports: scanned,
    logged: BOOK_42,
  },
];
