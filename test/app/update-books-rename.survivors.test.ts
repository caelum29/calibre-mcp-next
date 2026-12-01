// Added after the #245 mutation run: the one search a change of case makes for its reach reads only
// the count, none when no Book of the Selection would change, and its failure ends the Preview with
// the Library named and nothing written.
import { describe, expect, it } from "vitest";
import { createCategoryItems } from "../../src/app/category-items.js";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import { updateBooks, type UpdateBooksRequest } from "../../src/app/update-books.js";
import type { ContentServerError } from "../../src/domain/content-server/content-server-error.js";
import { err } from "../../src/domain/kernel/result.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { FakeSigner } from "../fakes/fake-signer.js";

const url = "http://localhost:8080";
const LIB = "test-library";

const shelf = (tags: string[][]) =>
  new FakeContentServer({
    info: { libraries: [aLibrary({ id: LIB, name: LIB })], defaultLibraryId: LIB },
    books: { [LIB]: tags.map((own, at) => aBook({ id: at + 1, tags: own })) },
    matches: { [LIB]: { 'tags:"=python"': [1, 2, 3] } },
  });

const run = (server: FakeContentServer, request: UpdateBooksRequest) =>
  updateBooks(
    {
      server,
      writes: server,
      libraries: createLibraryResolver({ server }),
      items: createCategoryItems({ server }),
      signer: new FakeSigner(),
      clock: { now: () => Date.parse("2026-11-30T12:00:00Z") },
      settings: { serverUrl: url },
    },
    request,
  );

const caseOnly: UpdateBooksRequest = { ids: [1, 2], renameTags: [{ from: "python", to: "Python" }] };

describe("updateBooks: the reach search of a change of case", () => {
  it("asks the exact tag search for its total and no ids", async () => {
    const server = shelf([["python"], ["x"]]);
    await run(server, caseOnly);
    expect(server.searches).toEqual([{ libraryId: LIB, query: 'tags:"=python"', offset: 0, limit: 0 }]);
  });

  it("searches nothing when the Library already spells the tag as to", async () => {
    const server = shelf([["Python"], ["x"]]);
    await run(server, caseOnly);
    expect(server.searches).toEqual([]);
  });

  it("fails with the search's error, naming the Library, and writes nothing", async () => {
    const server = shelf([["python"], ["x"]]);
    const timeout: ContentServerError = { code: "timeout", retryable: true, url, attempts: 3 };
    server.failSearchWith(timeout);
    expect([await run(server, caseOnly), server.writes]).toEqual([err({ ...timeout, libraryId: LIB }), []]);
  });
});
