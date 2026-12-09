// Catalog scenarios of calibre_get_book_outline; the order is the one the catalog property takes (its first is used).
import { BOOK_TEXT_SOURCE } from "../../../src/app/ports/book-text.js";
import { FakeBookTextSource } from "../../fakes/fake-book-text-source.js";
import { oneBookShelf, lockedText, MY, BOOK_42 } from "../shelves.js";
import type { Scenario } from "./scenario.js";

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

/** Book 42's text has no outline source and no chapter headings. */
const flatBook = () => [
  { token: BOOK_TEXT_SOURCE, value: new FakeBookTextSource({ "My_Books/42": { pdf: "Plain text, no headings." } }) },
];

export const getBookOutlineScenarios: Scenario[] = [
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
];
