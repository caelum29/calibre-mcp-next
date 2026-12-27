// Use-case seam (#498, ADR-0044): an expression that names a Saved search or Virtual library the Library
// lacks fails with that name and the Library's own, from every use-case that takes an expression.
import { describe, expect, it } from "vitest";
import { createCategoryItems } from "../../src/app/category-items.js";
import { checkMetadata } from "../../src/app/check-metadata.js";
import { findBooks } from "../../src/app/find-books.js";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import { searchFullText } from "../../src/app/search-full-text.js";
import { updateBooks } from "../../src/app/update-books.js";
import { createSnowballStemmer } from "../../src/adapters/matching/snowball-stemmer.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { FakeSigner } from "../fakes/fake-signer.js";
import { FakeTextExtractor } from "../fakes/fake-text-extractor.js";
import { ManualClock } from "../fakes/manual-clock.js";

const LIB = "Programming_Books";
const serverUrl = "http://localhost:8080";
const KNOWN = 'vl:"Agent Lab" and search:"=Last 2 years"';

const shelf = () =>
  new FakeContentServer({
    info: { libraries: [aLibrary({ id: LIB, name: "Programming Books" })], defaultLibraryId: LIB },
    books: { [LIB]: [aBook({ id: 7 }), aBook({ id: 8 })] },
    matches: { [LIB]: { [KNOWN]: [7] } },
    ftsLibraryIds: [LIB],
    fullText: { [LIB]: { rag: { bookIds: [8, 7] } } },
    savedSearches: { [LIB]: ["Last 2 years", "Rust"] },
    virtualLibraries: { [LIB]: ["Agent Lab"] },
  });

const portsOver = (server: FakeContentServer) => ({ server, libraries: createLibraryResolver({ server }) });

const updatePorts = (server: FakeContentServer) => ({
  ...portsOver(server),
  writes: server,
  items: createCategoryItems({ server }),
  signer: new FakeSigner(),
  clock: { now: () => Date.parse("2026-11-30T12:00:00Z") },
  settings: { serverUrl },
});

/** Every use-case whose `query` is a Search expression, by the tool that calls it. */
const CALLERS: [string, (server: FakeContentServer, query: string) => Promise<{ ok: boolean; error?: unknown }>][] = [
  ["calibre_find_books", (server, query) => findBooks(portsOver(server), { query, limit: 20 })],
  ["calibre_update_books", (server, query) => updateBooks(updatePorts(server), { query, addTags: ["to-read"] })],
  [
    "calibre_check_metadata",
    (server, query) =>
      checkMetadata(
        {
          ...portsOver(server),
          extractor: new FakeTextExtractor(),
          clock: new ManualClock(),
          settings: { writeEnabled: false },
        },
        { query, limit: 20 },
      ),
  ],
];

const fullText = (server: FakeContentServer, within: string) =>
  searchFullText(
    { ...portsOver(server), stemmer: createSnowballStemmer(), clock: new ManualClock() },
    { query: "rag", within, limit: 5 },
  );

describe.each(CALLERS)("%s with a query that names a Saved search or Virtual library (#498)", (_, call) => {
  it.each([
    ['search:"=Rustt"', { kind: "savedSearches", term: 'search:"=Rustt"', names: ["Last 2 years", "Rust"] }],
    ['tags:"x" and vl:"Agent lab"', { kind: "virtualLibraries", term: 'vl:"Agent lab"', names: ["Agent Lab"] }],
  ])("refuses %s as invalid_query with the unknown term and the Library's names", async (query, unknownName) => {
    expect(await call(shelf(), query)).toMatchObject({
      ok: false,
      error: { code: "invalid_query", query, libraryId: LIB, unknownName },
    });
  });

  it("answers an expression that nests two known names, reading no names", async () => {
    const server = shelf();
    expect(await call(server, KNOWN)).toMatchObject({ ok: true });
    expect(server.namedSearchReads).toEqual([]);
  });

  it("keeps the plain refusal when the names cannot be read", async () => {
    const server = shelf();
    server.failNamesOf("savedSearches", LIB);
    const result = await call(server, 'search:"=Rustt"');
    expect(result).toMatchObject({
      ok: false,
      error: { code: "invalid_query", reason: expect.stringContaining("unclosed parenthesis") },
    });
    expect(result.error).not.toHaveProperty("unknownName");
  });
});

describe("calibre_search_full_text with a within that names one (#498)", () => {
  it("refuses an unknown name as invalid_input about within, with the Library's names", async () => {
    const within = 'vl:"Agent lab"';
    expect(await fullText(shelf(), within)).toEqual({
      ok: false,
      error: {
        code: "invalid_input",
        reason: "unparsable_within",
        within,
        libraryId: LIB,
        unknownName: { kind: "virtualLibraries", term: within, names: ["Agent Lab"] },
      },
    });
  });

  it("searches within a known name", async () => {
    expect(await fullText(shelf(), KNOWN)).toMatchObject({ ok: true, value: { total: 1 } });
  });
});
