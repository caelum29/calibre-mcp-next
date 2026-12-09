// Catalog scenarios of calibre_search_notes; the order is the one the catalog property takes (its first is used).
import { FakeContentServer } from "../../fakes/fake-content-server.js";
import { myBooks, work, unreachable, MY, NOTHING } from "../shelves.js";
import type { Scenario } from "./scenario.js";

/** My_Books holds Notes on an author and two tags, and an author without one; intro finds two. */
const notedShelf = (writes: "allowed" | "refused" = "allowed") =>
  new FakeContentServer({
    info: { libraries: [myBooks, work], defaultLibraryId: myBooks.id },
    writeAccess:
      writes === "refused"
        ? { access: "refused", reason: "Anonymous users are not allowed to make changes" }
        : { access: "allowed" },
    notes: {
      [myBooks.id]: [
        { category: "authors", item: "Jane Austen", text: "A good first author for Regency England." },
        { category: "tags", item: "Rust", text: "A good intro to Rust ownership.", excerpt: "…intro to Rust…" },
        { category: "authors", item: "Steve Klabnik", text: "Wrote the intro book on Rust." },
        { category: "authors", item: "Charles Dickens", text: "" },
      ],
    },
  });

export const searchNotesScenarios: Scenario[] = [
  {
    title: "text search",
    tool: "calibre_search_notes",
    args: { query: "intro" },
    server: notedShelf,
    logged: MY,
  },
  {
    title: "first page of a search",
    tool: "calibre_search_notes",
    args: { query: "intro", limit: 1 },
    server: notedShelf,
    logged: MY,
  },
  {
    title: "one item's whole Note, without write access",
    tool: "calibre_search_notes",
    args: { category: "authors", item: "Jane Austen" },
    server: () => notedShelf("refused"),
    logged: MY,
  },
  {
    title: "an item without a Note",
    tool: "calibre_search_notes",
    args: { category: "authors", item: "Charles Dickens" },
    server: notedShelf,
    logged: MY,
  },
  {
    title: "no such item",
    tool: "calibre_search_notes",
    args: { category: "authors", item: "Nobody" },
    server: notedShelf,
    logged: MY,
  },
  {
    title: "no match",
    tool: "calibre_search_notes",
    args: { query: "zzzz" },
    server: notedShelf,
    logged: MY,
  },
  {
    title: "neither form",
    tool: "calibre_search_notes",
    args: {},
    server: notedShelf,
    logged: NOTHING,
  },
  {
    title: "both forms",
    tool: "calibre_search_notes",
    args: { query: "intro", category: "authors", item: "Jane Austen" },
    server: notedShelf,
    logged: NOTHING,
  },
  {
    title: "Content Server refuses writes",
    tool: "calibre_search_notes",
    args: { query: "intro" },
    server: () => notedShelf("refused"),
    logged: MY,
  },
  {
    title: "Content Server unreachable",
    tool: "calibre_search_notes",
    args: { query: "intro" },
    server: unreachable,
    logged: NOTHING,
  },
];
