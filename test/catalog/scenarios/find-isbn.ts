// Catalog scenarios of calibre_find_isbn; the order is the one the catalog property takes (its first is used).
import { TEXT_EXTRACTOR } from "../../../src/app/ports/converters.js";
import { aBook } from "../../fakes/builders.js";
import { FakeContentServer, formatFileKey } from "../../fakes/fake-content-server.js";
import { FakeTextExtractor } from "../../fakes/fake-text-extractor.js";
import { fakeSettings } from "../../helpers.js";
import { myBooks, work, MY } from "../shelves.js";
import type { Scenario } from "./scenario.js";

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

export const findIsbnScenarios: Scenario[] = [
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
];
