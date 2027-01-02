// Use-case seam (#918): how calibre_check_metadata and calibre_find_duplicates take their Books from a
// query or book_ids: a refused query is named as the agent wrote it, an empty book_ids does not stop a
// query, two ways are refused before anything is read, and what a run over the cap shows.
import { describe, expect, it } from "vitest";
import { checkMetadata } from "../../src/app/check-metadata.js";
import { findDuplicates } from "../../src/app/find-duplicates.js";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import { encodeCheckCursor } from "../../src/domain/curation/check-cursor.js";
import { MAX_CHECKED_BOOKS } from "../../src/domain/curation/check-run.js";
import { encodeDuplicateCursor } from "../../src/domain/curation/duplicate-cursor.js";
import { MAX_COMPARED_BOOKS } from "../../src/domain/curation/duplicate-run.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { FakeTextExtractor } from "../fakes/fake-text-extractor.js";
import { ManualClock } from "../fakes/manual-clock.js";

const LIB = "My_Books";
const ISBN = "isbn:0321127420";
const ISBN_SENT = "(identifiers:isbn:9780321127426 or identifiers:isbn:0321127420)";

/** A Library of Books 1 to `size`. */
const serving = (size: number, matches: Record<string, number[]> = {}) =>
  new FakeContentServer({
    info: { libraries: [aLibrary({ id: LIB, name: "My Books" })], defaultLibraryId: LIB },
    books: { [LIB]: Array.from({ length: size }, (_, i) => aBook({ id: i + 1, title: `Title zq${i}x` })) },
    matches: { [LIB]: matches },
    virtualLibraries: { [LIB]: ["Agent Lab"] },
  });

interface Call {
  query?: string;
  bookIds?: number[];
  cursor?: string;
}

const check = (server: FakeContentServer, call: Call) =>
  checkMetadata(
    {
      server,
      libraries: createLibraryResolver({ server }),
      extractor: new FakeTextExtractor(),
      clock: new ManualClock(),
      settings: { writeEnabled: false },
    },
    { limit: 20, ...call },
  );

const duplicates = (server: FakeContentServer, call: Call) =>
  findDuplicates(
    { server, libraries: createLibraryResolver({ server }), settings: { writeEnabled: false } },
    { limit: 20, ...call },
  );

const overCap = Math.max(MAX_CHECKED_BOOKS, MAX_COMPARED_BOOKS) + 1;

describe.each([
  ["calibre_check_metadata", check, 2],
  ["calibre_find_duplicates", duplicates, 2],
  ["calibre_find_duplicates in a Library over the cap", duplicates, overCap],
])("%s: a refused query (#918)", (_tool, call, size) => {
  it.each([
    [
      "one Calibre cannot parse",
      'vl:"Nope"',
      (server: FakeContentServer) => server.failNamesOf("virtualLibraries", LIB),
    ],
    ["a template search", 'template:"program: 1"', () => undefined],
    ["an unknown Virtual library", 'vl:"Nope"', () => undefined],
    ["an unknown Saved search", 'search:"=Nope"', () => undefined],
  ])("names the rewritten expression as the agent wrote it: %s", async (_what, term, arrange) => {
    const server = serving(size);
    arrange(server);
    const query = `${ISBN} and ${term}`;
    expect(await call(server, { query })).toMatchObject({
      ok: false,
      error: { code: "invalid_query", query, libraryId: LIB },
    });
    expect(server.searches.at(-1)?.query).toBe(`${ISBN_SENT} and ${term}`);
  });
});

describe.each([
  ["calibre_check_metadata", check, { matched: 1 }],
  ["calibre_find_duplicates", duplicates, { selected: 1 }],
])("%s: one way of naming Books (#918)", (_tool, call, one) => {
  it("runs the query next to an empty book_ids", async () => {
    const server = serving(3, { "tags:go": [2] });
    expect(await call(server, { query: "tags:go", bookIds: [] })).toMatchObject({
      ok: true,
      value: { query: "tags:go", bookIds: null, ...one },
    });
  });

  it.each([
    ["alone", {}],
    ["next to a blank query", { query: " " }],
  ])("refuses an empty book_ids %s before the Library is read (#866)", async (_what, extra) => {
    const server = serving(3);
    server.failWith({ code: "unreachable", retryable: true, url: "http://localhost:8080" });
    expect(await call(server, { ...extra, bookIds: [] })).toEqual({
      ok: false,
      error: { code: "invalid_input", reason: "selection_empty" },
    });
  });

  it("takes book_ids next to a blank query", async () => {
    expect(await call(serving(3), { query: " ", bookIds: [2] })).toMatchObject({
      ok: true,
      value: { query: null, bookIds: [2], ...one },
    });
  });

  it("refuses both before the Cursor or the Library is read", async () => {
    const server = serving(3);
    server.failWith({ code: "unreachable", retryable: true, url: "http://localhost:8080" });
    expect(await call(server, { query: "tags:go", bookIds: [2], cursor: "not-a-cursor" })).toEqual({
      ok: false,
      error: { code: "invalid_input", reason: "selection_both" },
    });
  });
});

describe.each([
  [
    "calibre_check_metadata",
    check,
    encodeCheckCursor({ libraryId: LIB, query: "", bookIds: [1, 2], checks: ["no_isbn"], offset: 1 }),
  ],
  [
    "calibre_find_duplicates",
    duplicates,
    encodeDuplicateCursor({ libraryId: LIB, query: "", bookIds: [1, 2], after: 0 }),
  ],
])("%s: an empty book_ids next to a Cursor (#866)", (_tool, call, cursor) => {
  it("goes on with the Cursor's run", async () => {
    expect(await call(serving(3), { bookIds: [], cursor })).toMatchObject({ ok: true, value: { bookIds: [1, 2] } });
  });
});

describe("a run over the cap (#918)", () => {
  const query = `genre:x or ${ISBN}`;
  const sentQuery = `genre:x or ${ISBN_SENT}`;
  const server = serving(overCap, { [sentQuery]: Array.from({ length: overCap }, (_, i) => i + 1) });

  it("calibre_find_duplicates says which expression was sent, and shows no hints", async () => {
    expect(await duplicates(server, { query })).toMatchObject({
      ok: true,
      value: { capped: true, selected: overCap, query, sentQuery, hints: [] },
    });
  });

  it("calibre_check_metadata says which expression was sent, and shows its hints", async () => {
    expect(await check(server, { query })).toMatchObject({
      ok: true,
      value: { capped: true, matched: overCap, sentQuery, hints: [expect.stringMatching(/^`genre:` is not a Field/)] },
    });
  });
});
