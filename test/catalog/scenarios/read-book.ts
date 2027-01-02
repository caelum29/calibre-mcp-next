// Catalog scenarios of calibre_read_book; the order is the one the catalog property takes (its first is used).
import { BOOK_TEXT_SOURCE } from "../../../src/app/ports/book-text.js";
import { FIGURE_INVENTORY_SOURCE } from "../../../src/app/ports/figure-inventory.js";
import { encodeReadCursor } from "../../../src/domain/reading/read-cursor.js";
import { FakeBookTextSource } from "../../fakes/fake-book-text-source.js";
import { FakeFigureInventorySource } from "../../fakes/fake-figure-inventory-source.js";
import { myBooks, twoLibraries, unreachable, bookTexts, lockedText, MY, BOOK_42 } from "../shelves.js";
import type { Scenario } from "./scenario.js";

/** Every Book text fails: pdftotext is not installed, a Server fault after the Library is resolved. */
const noConverter = () => {
  const texts = new FakeBookTextSource({});
  texts.failWith({ code: "converter_missing", retryable: false, format: "pdf", converter: "pdftotext" });
  return [{ token: BOOK_TEXT_SOURCE, value: texts }];
};

// Server-issued cursor into My_Books: a call that carries one names its Library even when it fails.
const readCursor = encodeReadCursor({
  libraryId: myBooks.id,
  bookId: 42,
  format: "pdf",
  textLength: 30_000,
  offset: 8000,
});

/** A PDF whose first window has more Figures than it names, one of them a label alone. */
const withFigures = () => {
  const texts = new FakeBookTextSource({ "My_Books/42": { pdf: "Figure 1. A boat.\n".repeat(40) } });
  const figures = Array.from({ length: 12 }, (_, i) => ({
    index: i,
    page: 1,
    label: `1.${i}`,
    caption: i === 1 ? "" : "A boat.",
    offset: i * 18,
  }));
  return [
    { token: BOOK_TEXT_SOURCE, value: texts },
    { token: FIGURE_INVENTORY_SOURCE, value: new FakeFigureInventorySource(texts, { "My_Books/42": { figures } }) },
  ];
};

const unreadFigures = () => {
  const texts = new FakeBookTextSource({ "My_Books/42": { pdf: "Figure 1. A boat.\n".repeat(40) } });
  const inventories = new FakeFigureInventorySource(texts, { "My_Books/42": { figures: [] } });
  inventories.failWith({ code: "extraction_failed", retryable: false, format: "pdf", detail: "broken" });
  return [
    { token: BOOK_TEXT_SOURCE, value: texts },
    { token: FIGURE_INVENTORY_SOURCE, value: inventories },
  ];
};

export const readBookScenarios: Scenario[] = [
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
    title: "until beside a cursor, refused before the Library is chosen",
    tool: "calibre_read_book",
    args: { book_id: 42, cursor: readCursor, until: 9000 },
    server: twoLibraries,
    ports: bookTexts,
    logged: { bookIds: [42] },
  },
  {
    title: "window with Figures",
    tool: "calibre_read_book",
    args: { book_id: 42 },
    server: twoLibraries,
    ports: withFigures,
    logged: BOOK_42,
  },
  {
    title: "window whose Figures cannot be read",
    tool: "calibre_read_book",
    args: { book_id: 42 },
    server: twoLibraries,
    ports: unreadFigures,
    logged: BOOK_42,
  },
];
