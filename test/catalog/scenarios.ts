// One or more calls per listed tool, over fakes, shared by the catalog-wide checks (channel parity,
// read-only, the property over every tool). A new tool adds its scenarios here: the checks fail for
// a listed tool that has none.
import type { Settings } from "../../src/app/ports.js";
import type { JsonObject } from "../../src/domain/json.js";
import { aLibrary } from "../fakes/builders.js";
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
];
