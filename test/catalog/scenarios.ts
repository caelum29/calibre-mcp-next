// One or more calls per listed tool, over fakes, shared by the catalog-wide checks (channel parity,
// read-only, the property over every tool). A new tool adds its scenarios here: the checks fail for
// a listed tool that has none.
import type { Settings } from "../../src/app/ports.js";
import type { JsonObject } from "../../src/domain/json.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { fakeSettings } from "../helpers.js";

export interface Scenario {
  title: string;
  tool: string;
  args: JsonObject;
  server: () => FakeContentServer;
  settings?: Settings;
}

const myBooks = aLibrary({ id: "My_Books", name: "My Books" });
const work = aLibrary({ id: "Work", name: "Work" });

const twoLibraries = (defaultLibraryId = myBooks.id) =>
  new FakeContentServer({
    info: { libraries: [myBooks, work], defaultLibraryId },
    ftsLibraryIds: [myBooks.id],
    bookCounts: { [myBooks.id]: 3000, [work.id]: 40 },
  });

const unreachable = () => {
  const server = twoLibraries();
  server.failWith({ code: "unreachable", retryable: true, url: fakeSettings.serverUrl });
  return server;
};

const slowCount = () => {
  const server = twoLibraries("Old_Library");
  server.failBookCountWith(work.id, { code: "timeout", retryable: true, url: fakeSettings.serverUrl, attempts: 3 });
  return server;
};

/** My_Books holds 30 Books, 25 of them tagged python. */
const pythonShelf = () => {
  const books = Array.from({ length: 30 }, (_, i) => aBook({ title: `Book number ${i + 1}`, authors: ["A. Author"] }));
  return new FakeContentServer({
    info: { libraries: [myBooks, work], defaultLibraryId: myBooks.id },
    books: { [myBooks.id]: books },
    matches: { [myBooks.id]: { 'tags:"python"': books.slice(0, 25).map((b) => b.id) } },
  });
};

export const SCENARIOS: Scenario[] = [
  { title: "two Libraries", tool: "calibre_status", args: {}, server: twoLibraries },
  {
    title: "basic login over a network, writes on",
    tool: "calibre_status",
    args: {},
    server: () => new FakeContentServer({ info: { authScheme: "basic" } }),
    settings: { ...fakeSettings, serverUrl: "http://calibre.lan:8080", writeEnabled: true },
  },
  { title: "Content Server unreachable", tool: "calibre_status", args: {}, server: unreachable },
  { title: "two Libraries", tool: "calibre_list_libraries", args: {}, server: twoLibraries },
  { title: "unlisted default, one count failed", tool: "calibre_list_libraries", args: {}, server: slowCount },
  { title: "Content Server unreachable", tool: "calibre_list_libraries", args: {}, server: unreachable },
  {
    title: "a page with a cursor",
    tool: "calibre_find_books",
    args: { query: 'tags:"python"', limit: 10 },
    server: pythonShelf,
  },
  {
    title: "every Book, last page",
    tool: "calibre_find_books",
    args: { library: "My Books", limit: 50 },
    server: pythonShelf,
  },
  { title: "count only", tool: "calibre_find_books", args: { query: 'tags:"python"', limit: 0 }, server: pythonShelf },
  { title: "no match", tool: "calibre_find_books", args: { query: "title:nothing" }, server: pythonShelf },
  { title: "unknown Library", tool: "calibre_find_books", args: { library: "Nope" }, server: pythonShelf },
  { title: "Content Server unreachable", tool: "calibre_find_books", args: {}, server: unreachable },
];
