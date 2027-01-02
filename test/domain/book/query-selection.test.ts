// The domain service that turns a Search expression into the Books it selects (#918), over
// FakeContentServer: the ids up to a cap and the total, the expression sent, the Search hints judged
// on the agent's expression, and a refusal that names the agent's expression.
import { describe, expect, it } from "vitest";
import { selectByQuery } from "../../../src/domain/book/query-selection.js";
import { EVERY_HIT } from "../../../src/domain/book/search.js";
import type { ContentServerError } from "../../../src/domain/content-server/content-server-error.js";
import { aBook, aLibrary } from "../../fakes/builders.js";
import { FakeContentServer } from "../../fakes/fake-content-server.js";

const libraryId = "My_Books";
const timeout: ContentServerError = { code: "timeout", retryable: true, url: "http://localhost:8080", attempts: 3 };
const ISBN = "isbn:0321127420";
const ISBN_SENT = "(identifiers:isbn:9780321127426 or identifiers:isbn:0321127420)";

/** A Library of Books 1 to `size`. */
const serving = (size: number, matches: Record<string, number[]> = {}) =>
  new FakeContentServer({
    info: { libraries: [aLibrary({ id: libraryId, name: "My Books" })], defaultLibraryId: libraryId },
    books: { [libraryId]: Array.from({ length: size }, (_, i) => aBook({ id: i + 1, title: "Go" })) },
    matches: { [libraryId]: matches },
    virtualLibraries: { [libraryId]: ["Agent Lab"] },
  });

const select = (server: FakeContentServer, query: string, cap = EVERY_HIT) =>
  selectByQuery(server, { libraryId, query, cap });

describe("selectByQuery: the Books", () => {
  it("gives the ids up to the cap, and how many Books the expression selects", async () => {
    const server = serving(4, { "tags:go": [1, 2, 4] });
    expect(await select(server, "tags:go", 2)).toEqual({
      ok: true,
      value: { bookIds: [1, 2], total: 3, sentQuery: null, hints: [] },
    });
  });

  it("gives every hit for EVERY_HIT", async () => {
    const ids = Array.from({ length: 2500 }, (_, i) => i + 1);
    const result = await select(serving(2500, { "tags:go": ids }), "tags:go", EVERY_HIT);
    expect(result).toMatchObject({ ok: true, value: { bookIds: ids, total: 2500 } });
  });

  it("selects every Book for an empty expression, with no hints", async () => {
    expect(await select(serving(3), "")).toEqual({
      ok: true,
      value: { bookIds: [1, 2, 3], total: 3, sentQuery: null, hints: [] },
    });
  });
});

describe("selectByQuery: the expression sent", () => {
  it("sends a rewritten expression and names it", async () => {
    const server = serving(2, { [ISBN_SENT]: [2] });
    expect(await select(server, ISBN)).toMatchObject({ ok: true, value: { bookIds: [2], sentQuery: ISBN_SENT } });
    expect(server.searches.map(({ query }) => query)).toEqual([ISBN_SENT]);
  });

  it("names the rewritten expression over the cap too", async () => {
    const server = serving(3, { [ISBN_SENT]: [1, 2, 3] });
    expect(await select(server, ISBN, 1)).toMatchObject({ ok: true, value: { total: 3, sentQuery: ISBN_SENT } });
  });
});

describe("selectByQuery: the Search hints", () => {
  it("judges the expression the agent wrote, not the one sent", async () => {
    const result = await select(serving(1), `${ISBN} and tags:"go`);
    expect(result).toMatchObject({
      ok: true,
      value: {
        total: 0,
        sentQuery: `${ISBN_SENT} and tags:"go`,
        hints: [expect.stringContaining('Closed at the end, it reads isbn:0321127420 and tags:"go"')],
      },
    });
  });

  it("hints over the cap too", async () => {
    const result = await select(serving(2, { "genre:x": [1, 2] }), "genre:x", 1);
    expect(result).toMatchObject({ ok: true, value: { hints: [expect.stringMatching(/^`genre:` is not a Field/)] } });
  });

  it("gives no filler-word hint", async () => {
    const result = await select(serving(1, { "books about go": [1] }), "books about go");
    expect(result).toMatchObject({ ok: true, value: { total: 1, hints: [] } });
  });

  it("gives the Books without the hint when the read of the search terms fails", async () => {
    const server = serving(1, { "genre:x": [1] });
    server.failSearchTermsWith(timeout);
    expect(await select(server, "genre:x")).toMatchObject({ ok: true, value: { bookIds: [1], hints: [] } });
  });
});

describe("selectByQuery: a failure", () => {
  it.each([
    [
      "one Calibre cannot parse",
      'vl:"Nope"',
      (server: FakeContentServer) => server.failNamesOf("virtualLibraries", libraryId),
    ],
    ["a template search", 'template:"program: 1"', () => undefined],
    ["an unknown Virtual library", 'vl:"Nope"', () => undefined],
    ["an unknown Saved search", 'search:"=Nope"', () => undefined],
  ])("names a refused expression as the agent wrote it, and changes nothing else: %s", async (_what, term, arrange) => {
    const server = serving(1);
    arrange(server);
    const refused = await server.search(libraryId, `${ISBN_SENT} and ${term}`, { offset: 0, limit: 1 });
    expect(refused).toMatchObject({ ok: false, error: { code: "invalid_query" } });
    const query = `${ISBN} and ${term}`;
    expect(await select(server, query)).toEqual({ ok: false, error: { ...(!refused.ok && refused.error), query } });
  });

  it("passes any other failure on as it is", async () => {
    const server = serving(1);
    server.failSearchWith(timeout);
    expect(await select(server, ISBN)).toEqual({ ok: false, error: timeout });
  });
});
