// A Library with one Book for each Metadata check ported from the Old server (#458), and a series
// with a gap: shared by the use-case test and the MCP client test.
import type { MetadataCheck } from "../../src/domain/curation/metadata-check.js";
import { aBook, aLibrary } from "./builders.js";
import { FakeContentServer, type FakeBook } from "./fake-content-server.js";

/** The checks of #456, for a test whose bare Books are only about their ISBN. */
export const ISBN_CHECKS: MetadataCheck[] = ["no_isbn", "isbn_invalid", "isbn_not_13"];

/** The checks the shelf has one failing Book (or series) for, in run order. */
export const NEW_CHECKS: MetadataCheck[] = [
  "missing_metadata",
  "raw_filename_title",
  "authors_suspect",
  "author_sort_mismatch",
  "series_gaps",
];

const library = aLibrary({ id: "My_Books", name: "My Books" });

/** A Book with every Field the new checks read but a publisher, unless `over` changes one. */
const unpublished = (id: number, over: Partial<FakeBook> = {}): FakeBook => ({
  ...aBook({ id, title: `Good Title ${id}`, authors: ["Real Author"], tags: ["t"] }),
  published: "2020-01-01T00:00:00+00:00",
  authorSort: "Author, Real",
  ...over,
});

/** A Book that passes every new check unless `over` breaks one. */
const clean = (id: number, over: Partial<FakeBook> = {}): FakeBook => unpublished(id, { publisher: "P", ...over });

/** Books 301 to 304 each fail one check; Books 305 and 306 are volumes 1 and 3 of one series. */
export function fieldShelf() {
  const books = [
    unpublished(301, { tags: [] }),
    clean(302, { title: "pro-vim-2014" }),
    clean(303, { authors: ["PRESSMAN;"], authorSort: "PRESSMAN;" }),
    clean(304, { authorSort: "Real Author" }),
    clean(305, { series: { name: "Dune", index: 1 } }),
    clean(306, { series: { name: "Dune", index: 3 } }),
  ];
  const server = new FakeContentServer({
    info: { libraries: [library], defaultLibraryId: library.id },
    books: { [library.id]: books },
    matches: { [library.id]: { "series:dune": [305, 306] } },
  });
  return { server };
}
