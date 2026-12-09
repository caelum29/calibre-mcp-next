// Catalog scenarios of calibre_search_annotations; the order is the one the catalog property takes (its first is used).
import { anAnnotation } from "../../fakes/builders.js";
import { FakeContentServer } from "../../fakes/fake-content-server.js";
import { myBooks, work, unreachable, MY, NOTHING } from "../shelves.js";
import type { Scenario } from "./scenario.js";

/** My_Books holds three Annotations of Book 8 and a removed one; irony finds two of them. */
const annotatedShelf = (writes: "allowed" | "refused" = "allowed") =>
  new FakeContentServer({
    info: { libraries: [myBooks, work], defaultLibraryId: myBooks.id },
    writeAccess:
      writes === "refused"
        ? { access: "refused", reason: "Anonymous users are not allowed to make changes" }
        : { access: "allowed" },
    annotations: {
      [myBooks.id]: [
        anAnnotation({ id: 6, bookId: 8, bookTitle: "Pride and Prejudice", madeBy: { reader: "web", user: "reader" } }),
        anAnnotation({ id: 1, bookId: 8, bookTitle: "Pride and Prejudice", type: "bookmark", note: null, chapter: [] }),
        { id: 4, bookId: 8, removed: true },
        anAnnotation({ id: 2, bookId: 8, bookTitle: "Pride and Prejudice", chapter: ["Part One", "Chapter I."] }),
      ],
    },
    annotationSearches: { [myBooks.id]: { irony: [6, 2] } },
  });

export const searchAnnotationsScenarios: Scenario[] = [
  {
    title: "one Book's Annotations",
    tool: "calibre_search_annotations",
    args: { book_id: 8 },
    server: annotatedShelf,
    logged: { ...MY, bookIds: [8] },
  },
  {
    title: "text search",
    tool: "calibre_search_annotations",
    args: { query: "irony" },
    server: annotatedShelf,
    logged: { ...MY, bookIds: [8] },
  },
  {
    title: "bookmarks only, first page",
    tool: "calibre_search_annotations",
    args: { book_id: 8, type: "bookmark", limit: 1 },
    server: annotatedShelf,
    logged: { ...MY, bookIds: [8] },
  },
  {
    title: "no match",
    tool: "calibre_search_annotations",
    args: { query: "zzzz" },
    server: annotatedShelf,
    logged: MY,
  },
  {
    title: "neither query nor book_id",
    tool: "calibre_search_annotations",
    args: {},
    server: annotatedShelf,
    logged: NOTHING,
  },
  {
    title: "Content Server refuses writes",
    tool: "calibre_search_annotations",
    args: { book_id: 8 },
    server: () => annotatedShelf("refused"),
    logged: { ...MY, bookIds: [8] },
  },
  {
    title: "Content Server unreachable",
    tool: "calibre_search_annotations",
    args: { query: "irony" },
    server: unreachable,
    logged: NOTHING,
  },
];
