// Tool seam (#244): calibre_update_books with a query through the in-memory MCP client. The in-band
// Preview names the query and the count, lists the first 20 changing Books and "and N more", and
// the call that passes its confirmation writes them. A 500-Book result stays within the ~8K-token
// budget, with the same facts in the text and structuredContent (ADR-0010).
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import type { ContentServerError } from "../../src/domain/content-server/content-server-error.js";
import type { JsonObject } from "../../src/domain/kernel/json.js";
import { err } from "../../src/domain/kernel/result.js";
import { createContentServer } from "../../src/adapters/content-server/content-server.js";
import { parityGaps } from "../catalog/channel-parity.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { startReplayServer, type ReplayServer } from "../fakes/replay-server.js";
import { connectStdio, fakeSettings, type Connected } from "../helpers.js";

const open: Connected[] = [];
const replays: ReplayServer[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
  await Promise.all(replays.splice(0).map((r) => r.close()));
});

const LIB = "test-library";
const QUERY = 'tags:"=python" and not identifiers:isbn:true';
/** About 8K tokens at about 4 characters a token (ADR-0010). */
const BUDGET_CHARS = 32_000;

const range = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

/** `n` Python Books without the to-check tag, all found by `QUERY`. */
function pythonShelf(n: number): FakeContentServer {
  return new FakeContentServer({
    info: { libraries: [aLibrary({ id: LIB, name: LIB })], defaultLibraryId: LIB },
    books: {
      [LIB]: range(n).map((id) => aBook({ id, title: `Python Book ${id}`, authors: ["Ann Author"], tags: ["Python"] })),
    },
    matches: { [LIB]: { [QUERY]: range(n) } },
  });
}

async function connect(server: FakeContentServer) {
  const connected = await connectStdio({ pin: "2026-07-28" }, [], {
    server,
    settings: { ...fakeSettings, writeEnabled: true },
  });
  open.push(connected);
  return connected.client;
}

const textOf = (result: { content: { type: string; text?: string }[] }): string =>
  result.content.map((c) => (c.type === "text" ? (c.text ?? "") : "")).join("\n");

const update = (client: Connected["client"], args: JsonObject) =>
  client.callTool({ name: "calibre_update_books", arguments: { library_id: LIB, ...args } });

const confirmationOf = (structured: unknown) => z.object({ confirmation: z.string() }).parse(structured).confirmation;

describe("calibre_update_books with a query, in-band", () => {
  it("previews 37 Books as the first 20 and 17 more, then writes all 37 on the call with its confirmation", async () => {
    const server = pythonShelf(37);
    const client = await connect(server);
    const args = { query: QUERY, add_tags: ["to-check"] };
    const preview = await update(client, args);
    expect(preview.structuredContent).toMatchObject({
      outcome: "preview",
      query: QUERY,
      found: 37,
      unlisted_count: 17,
      unchanged_count: 0,
      book_ids: range(20),
    });
    const text = textOf(preview);
    expect(text).toContain(QUERY);
    expect(text).toContain("and 17 more");
    expect(text).toContain("the same query");
    expect(parityGaps(preview.structuredContent ?? {}, text)).toEqual([]);
    expect(server.writes).toEqual([]);

    const applied = await update(client, { ...args, confirmation: confirmationOf(preview.structuredContent) });
    expect(applied.structuredContent).toMatchObject({ outcome: "updated", query: QUERY, retry_ids: [] });
    expect(server.writes.map((w) => w.bookId)).toEqual(range(37));
  });

  it("keeps a 500-Book result within the budget, with the same facts in both channels", async () => {
    const server = pythonShelf(500);
    const client = await connect(server);
    const args = { query: QUERY, add_tags: ["to-check"] };
    const preview = await update(client, args);
    const applied = await update(client, { ...args, confirmation: confirmationOf(preview.structuredContent) });
    const text = textOf(applied);
    expect(applied.structuredContent).toMatchObject({ outcome: "updated", summarised: true, applied: range(500) });
    expect(text).toContain("500 applied");
    expect([text.length, JSON.stringify(applied.structuredContent).length].every((n) => n < BUDGET_CHARS)).toBe(true);
    expect(parityGaps(applied.structuredContent ?? {}, text)).toEqual([]);
  });

  it("keeps the failed Book and retry_ids of a 500-Book result over the budget", async () => {
    const server = pythonShelf(500);
    const client = await connect(server);
    const args = { query: QUERY, add_tags: ["to-check"] };
    const preview = await update(client, args);
    // Each write before the 400th is applied; refusing every one from there shows where it stopped.
    const refusal: ContentServerError = {
      code: "write_access_denied",
      retryable: false,
      url: fakeSettings.serverUrl,
      reason: "read-only",
    };
    let writes = 0;
    const setFields = server.setFields.bind(server);
    server.setFields = (...call) => {
      writes += 1;
      if (writes < 400) return setFields(...call);
      return Promise.resolve(err(refusal));
    };
    const applied = await update(client, { ...args, confirmation: confirmationOf(preview.structuredContent) });
    const text = textOf(applied);
    expect(applied.structuredContent).toMatchObject({
      summarised: true,
      books: [{ book_id: 400, outcome: "failed", error_code: "write_access_denied" }],
      retry_ids: range(500).slice(399),
    });
    expect(text).toContain("Book 400: failed [write_access_denied]");
    expect(text.length).toBeLessThan(BUDGET_CHARS);
    expect(parityGaps(applied.structuredContent ?? {}, text)).toEqual([]);
  });
});

// Added after the #244 mutation run: an Unconfirmed write is listed in full in a summarised result too.
describe("calibre_update_books with a query: a summarised result", () => {
  it("lists an Unconfirmed write as the one Book of a 500-Book result over the budget", async () => {
    const server = pythonShelf(500);
    const client = await connect(server);
    const args = { query: QUERY, add_tags: ["to-check"] };
    const preview = await update(client, args);
    const lost: ContentServerError = {
      code: "write_unconfirmed",
      retryable: false,
      url: fakeSettings.serverUrl,
      status: 500,
    };
    let writes = 0;
    const setFields = server.setFields.bind(server);
    server.setFields = (...call) => {
      writes += 1;
      if (writes < 450) return setFields(...call);
      return Promise.resolve(err(lost));
    };
    const applied = await update(client, { ...args, confirmation: confirmationOf(preview.structuredContent) });
    expect(applied.structuredContent).toMatchObject({
      summarised: true,
      books: [{ book_id: 450, outcome: "unconfirmed", error_code: "write_unconfirmed" }],
    });
    expect(parityGaps(applied.structuredContent ?? {}, textOf(applied))).toEqual([]);
  });
});

// Added after the #244 code review: a query Calibre cannot parse reaches the model as invalid_query.
describe("calibre_update_books with a query Calibre cannot parse", () => {
  it("answers invalid_query, and writes nothing", async () => {
    const server = pythonShelf(3);
    server.failSearchWith({
      code: "invalid_query",
      retryable: false,
      url: fakeSettings.serverUrl,
      query: "tags:(",
      reason: "unbalanced parenthesis",
    });
    const client = await connect(server);
    const result = await update(client, { query: "tags:(", add_tags: ["to-check"] });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(/^\[invalid_query\] /);
    expect(server.writes).toEqual([]);
  });
});

// #172: the query Selection goes through the same search as calibre_find_books, so a template
// search is refused before any request, the Preview call included.
describe("calibre_update_books with a template search", () => {
  it("refuses the Preview call as invalid_query, searching and writing nothing", async () => {
    const replay = await startReplayServer();
    replays.push(replay);
    const writes = new FakeContentServer();
    const settings = { ...fakeSettings, serverUrl: replay.url, writeEnabled: true };
    const connected = await connectStdio({ pin: "2026-07-28" }, [], {
      server: createContentServer(settings),
      writes,
      settings,
    });
    open.push(connected);
    const result = await update(connected.client, { query: 'template:"program: 1"', add_tags: ["to-check"] });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(/^\[invalid_query\] .*template searches are not allowed/i);
    expect(replay.requests.filter((r) => r.target.startsWith("/ajax/search/"))).toEqual([]);
    expect(writes.writes).toEqual([]);
  });
});

const yearShelf = (): FakeContentServer =>
  new FakeContentServer({
    info: { libraries: [aLibrary({ id: LIB, name: LIB })], defaultLibraryId: LIB },
    books: { [LIB]: [aBook({ id: 1, tags: ["Python"] })] },
    matches: { [LIB]: { "year:2020": [1] } },
  });

describe("calibre_update_books with a query that names no Field (#464)", () => {
  const hint = /^`year:` is not a Field .* Nearest: pubdate:\.$/;
  it("puts the hint after the first line of the Preview and in structuredContent", async () => {
    const preview = await update(await connect(yearShelf()), { query: "year:2020", add_tags: ["to-check"] });
    expect(preview.structuredContent).toMatchObject({ outcome: "preview", found: 1 });
    const line = textOf(preview).split("\n")[1];
    expect(line).toMatch(hint);
    expect(preview.structuredContent).toMatchObject({ hints: [line] });
  });

  it("adds the hint to the refusal of a query that finds no Book", async () => {
    const refused = await update(await connect(yearShelf()), { query: "year:1999", add_tags: ["to-check"] });
    expect(refused.isError).toBe(true);
    const lines = textOf(refused).split("\n");
    expect(lines[0]).toMatch(/^\[book_not_found\] The query "year:1999" finds no Book/);
    expect(lines[1]).toMatch(hint);
  });

  it("shows the hint in the form the human answers", async () => {
    const forms: string[] = [];
    const connected = await connectStdio({ pin: "2026-07-28" }, [], {
      server: yearShelf(),
      settings: { ...fakeSettings, writeEnabled: true },
      clientCapabilities: { elicitation: { form: {} } },
    });
    open.push(connected);
    connected.client.setRequestHandler("elicitation/create", (request) => {
      forms.push(request.params.message);
      return { action: "decline" };
    });
    await update(connected.client, { query: "year:2020", add_tags: ["to-check"] });
    expect(forms.join("").split("\n")[1]).toMatch(hint);
  });
});

// #465: a query reaches Calibre with the regex rewrite of calibre_find_books (ADR-0042, R2-Q2).
describe("calibre_update_books with a regex written as Python writes it (#465)", () => {
  const REGEX = String.raw`tags:"~^scanned \(no text\)$"`;
  const SENT = String.raw`tags:"~^scanned \\(no text\\)$"`;
  /** The search for the Library's spelling of the tag no Book carries yet (ADR-0039). */
  const SPELLING = 'tags:"=to-check"';

  /** Two scanned Books, which only the expression with the parentheses escaped again finds. */
  const scannedShelf = (): FakeContentServer =>
    new FakeContentServer({
      info: { libraries: [aLibrary({ id: LIB, name: LIB })], defaultLibraryId: LIB },
      books: { [LIB]: range(2).map((id) => aBook({ id, title: `Scan ${id}`, tags: ["scanned (no text)"] })) },
      matches: { [LIB]: { [SENT]: range(2) } },
    });

  it("searches the expression sent and names it in the Preview, keeping the agent's query", async () => {
    const server = scannedShelf();
    const client = await connect(server);
    const preview = await update(client, { query: REGEX, add_tags: ["to-check"] });
    expect(server.searches.map((s) => s.query)).toEqual([SENT, SPELLING]);
    expect(preview.structuredContent).toMatchObject({ outcome: "preview", query: REGEX, found: 2 });
    expect(textOf(preview).split("\n")[1]).toBe(
      String.raw`Sent to Calibre as ${SENT}, so a regex keeps the backslash Calibre's parser takes from \( and \).`,
    );
  });

  it("searches the expression sent again on the confirmation, and writes the Books it finds", async () => {
    const server = scannedShelf();
    const client = await connect(server);
    const args = { query: REGEX, add_tags: ["to-check"] };
    const preview = await update(client, args);
    const applied = await update(client, { ...args, confirmation: confirmationOf(preview.structuredContent) });
    expect(applied.structuredContent).toMatchObject({ outcome: "updated", query: REGEX, applied: range(2) });
    expect(server.searches.map((s) => s.query)).toEqual([SENT, SPELLING, SENT, SPELLING]);
  });

  it("names no sent expression for a query it sends as written", async () => {
    const server = scannedShelf();
    const client = await connect(server);
    const preview = await update(client, { query: SENT, add_tags: ["to-check"] });
    expect(textOf(preview)).not.toContain("Sent to Calibre");
  });

  // Added after the #465 mutation run: calibre_update_books sends an ISBN as written, so its line names no ISBN forms.
  it("names only the regex escape for a query that holds an ISBN too", async () => {
    const query = String.raw`isbn:0321127420 and tags:"~\(x\)"`;
    const sent = String.raw`isbn:0321127420 and tags:"~\\(x\\)"`;
    const server = new FakeContentServer({
      info: { libraries: [aLibrary({ id: LIB, name: LIB })], defaultLibraryId: LIB },
      books: { [LIB]: [aBook({ id: 1, title: "Scan 1" })] },
      matches: { [LIB]: { [sent]: [1] } },
    });
    const preview = await update(await connect(server), { query, add_tags: ["to-check"] });
    expect(textOf(preview).split("\n")[1]).toBe(
      String.raw`Sent to Calibre as ${sent}, so a regex keeps the backslash Calibre's parser takes from \( and \).`,
    );
  });
});

describe("calibre_update_books with a query that changes nothing (#635)", () => {
  it("puts the hint after the first line and in structuredContent", async () => {
    const result = await update(await connect(yearShelf()), { query: "year:2020", add_tags: ["Python"] });
    expect(result.structuredContent).toMatchObject({ outcome: "nothing_to_change" });
    const line = textOf(result).split("\n")[1];
    expect(line).toMatch(/^`year:` is not a Field .* Nearest: pubdate:\.$/);
    expect(result.structuredContent).toMatchObject({ hints: [line] });
  });

  it("has no hints for a book_ids call", async () => {
    const result = await update(await connect(yearShelf()), { book_ids: [1], add_tags: ["Python"] });
    expect(result.structuredContent).toMatchObject({ outcome: "nothing_to_change" });
    expect(result.structuredContent).not.toHaveProperty("hints");
  });
});
