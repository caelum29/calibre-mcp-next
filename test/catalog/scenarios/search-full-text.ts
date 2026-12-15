// Catalog scenarios of calibre_search_full_text; the order is the one the catalog property takes (its first is used).
import { aBook } from "../../fakes/builders.js";
import { FakeContentServer } from "../../fakes/fake-content-server.js";
import { myBooks, work, unreachable, detailedBook, MY, NOTHING } from "../shelves.js";
import type { Scenario } from "./scenario.js";

/** My_Books has full-text search on and two Books whose text matches darcy; Work has it off. */
const darcyShelf = () =>
  new FakeContentServer({
    info: { libraries: [myBooks, work], defaultLibraryId: myBooks.id },
    ftsLibraryIds: [myBooks.id],
    books: { [myBooks.id]: [aBook({ id: 8, title: "Pride and Prejudice", authors: ["Jane Austen"] }), detailedBook] },
    fullText: {
      [myBooks.id]: {
        darcy: {
          bookIds: [8, 42],
          snippets: { 8: ["…Between him and \u001cDarcy\u001e there was a very steady friendship…"], 42: [] },
        },
      },
    },
    ftsIndexing: { left: 3, total: 120 },
  });

export const searchFullTextScenarios: Scenario[] = [
  {
    title: "two hits",
    tool: "calibre_search_full_text",
    args: { query: "darcy" },
    server: darcyShelf,
    logged: { ...MY, bookIds: [8, 42] },
  },
  {
    title: "best one of two",
    tool: "calibre_search_full_text",
    args: { query: "darcy", limit: 1 },
    server: darcyShelf,
    logged: { ...MY, bookIds: [8] },
  },
  {
    title: "count only",
    tool: "calibre_search_full_text",
    args: { query: "darcy", limit: 0 },
    server: darcyShelf,
    logged: MY,
  },
  { title: "no match", tool: "calibre_search_full_text", args: { query: "zzzz" }, server: darcyShelf, logged: MY },
  {
    title: "no match within a Search expression",
    tool: "calibre_search_full_text",
    args: { query: "darcy", within: "tags:cooking" },
    server: darcyShelf,
    logged: MY,
  },
  {
    title: "full-text search off",
    tool: "calibre_search_full_text",
    args: { query: "darcy", library_id: "Work" },
    server: darcyShelf,
    logged: { libraryId: work.id },
  },
  {
    title: "Content Server unreachable",
    tool: "calibre_search_full_text",
    args: { query: "darcy" },
    server: unreachable,
    logged: NOTHING,
  },
];
