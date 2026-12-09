// Catalog scenarios of calibre_get_book; the order is the one the catalog property takes (its first is used).
import { unreachable, detailedBook, oneBookShelf, MY, BOOK_42 } from "../shelves.js";
import type { Scenario } from "./scenario.js";

export const getBookScenarios: Scenario[] = [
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
];
