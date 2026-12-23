// Catalog scenarios of calibre_list_libraries; the order is the one the catalog property takes (its first is used).
import { FakeContentServer } from "../../fakes/fake-content-server.js";
import { fakeSettings } from "../../helpers.js";
import { myBooks, work, twoLibraries, unreachable, NOTHING } from "../shelves.js";
import type { Scenario } from "./scenario.js";

const slowCount = () => {
  const server = twoLibraries("Old_Library");
  server.failBookCountWith(work.id, { code: "timeout", retryable: true, url: fakeSettings.serverUrl, attempts: 3 });
  return server;
};

/** My_Books with Custom columns, one with a Description (#399); Work's could not be read. */
const customColumns = () => {
  const server = new FakeContentServer({
    info: { libraries: [myBooks, work], defaultLibraryId: myBooks.id },
    bookCounts: { [myBooks.id]: 3000, [work.id]: 40 },
    customColumns: {
      [myBooks.id]: [
        { key: "#progress", datatype: "int", name: "Progress", description: "Pages read so far" },
        { key: "#read", datatype: "datetime", name: "Read" },
      ],
    },
  });
  server.failCustomColumnsWith(work.id, { code: "timeout", retryable: true, url: fakeSettings.serverUrl, attempts: 3 });
  return server;
};

/** My_Books with 25 Saved searches and a Virtual library (#498); Work's Saved searches could not be read. */
const namedSearches = () => {
  const server = new FakeContentServer({
    info: { libraries: [myBooks, work], defaultLibraryId: myBooks.id },
    bookCounts: { [myBooks.id]: 3000, [work.id]: 40 },
    savedSearches: { [myBooks.id]: Array.from({ length: 25 }, (_, i) => `Topic ${i + 1}`) },
    virtualLibraries: { [myBooks.id]: ["Agent Lab"] },
  });
  server.failNamesOf("savedSearches", work.id);
  return server;
};

export const listLibrariesScenarios: Scenario[] = [
  { title: "two Libraries", tool: "calibre_list_libraries", args: {}, server: twoLibraries, logged: NOTHING },
  {
    title: "Custom columns, one Library's unknown",
    tool: "calibre_list_libraries",
    args: {},
    server: customColumns,
    logged: NOTHING,
  },
  {
    title: "Saved searches and Virtual libraries, one Library's unknown",
    tool: "calibre_list_libraries",
    args: {},
    server: namedSearches,
    logged: NOTHING,
  },
  {
    title: "unlisted default, one count failed",
    tool: "calibre_list_libraries",
    args: {},
    server: slowCount,
    logged: NOTHING,
  },
  {
    title: "Content Server unreachable",
    tool: "calibre_list_libraries",
    args: {},
    server: unreachable,
    logged: NOTHING,
  },
];
