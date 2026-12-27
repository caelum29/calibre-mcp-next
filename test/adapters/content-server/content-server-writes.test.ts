// The set-fields adapter beyond the contract: what it sends (one POST, Calibre's rating units,
// the Book in loaded_book_ids), a refusal from the read-only server's recording, and an answer
// it cannot read. Everything replays from the replay server.
import { afterEach, describe, expect, it } from "vitest";
import { createContentServerPorts } from "../../../src/adapters/content-server/content-server-writes.js";
import { ManualClock } from "../../fakes/manual-clock.js";
import { PROBE_EPUB } from "../../fakes/record-targets.js";
import { startReplayServer, type ReplayOptions, type ReplayServer } from "../../fakes/replay-server.js";

const started: ReplayServer[] = [];
afterEach(async () => {
  await Promise.all(started.splice(0).map((s) => s.close()));
});

async function writesOver(options: ReplayOptions = {}) {
  const replay = await startReplayServer(options);
  started.push(replay);
  const settings = {
    serverUrl: replay.url,
    requestTimeoutMs: 1000,
    maxRetries: 2,
    retryBaseDelayMs: 1,
    totalDeadlineMs: 5000,
  };
  return { replay, writes: createContentServerPorts(settings).writes };
}

const sentJson = (replay: ReplayServer): unknown[] =>
  replay.requests.map((r) => ({
    method: r.method,
    target: r.target,
    json: JSON.parse(new TextDecoder().decode(r.body)) as unknown,
  }));

describe("set-fields over HTTP", () => {
  it("sends one POST with the changes and the Book in loaded_book_ids", async () => {
    const { replay, writes } = await writesOver();
    await writes.setFields({ libraryId: "test-library", bookId: 3, changes: { tags: ["probe"] } });
    expect(sentJson(replay)).toEqual([
      {
        method: "POST",
        target: "/cdb/set-fields/3/test-library",
        json: { changes: { tags: ["probe"] }, loaded_book_ids: [3] },
      },
    ]);
  });

  // #524: Calibre writes the Fields in the order sent, and the replay server cannot tell the orders apart
  it("sends the changes in the order given, so an author_sort stays after its authors", async () => {
    const { replay, writes } = await writesOver({ writeServer: "author-sort" });
    const changes = { authors: ["Alexander Hamilton", "John Jay"], author_sort: "Sent after authors" };
    await writes.setFields({ libraryId: "test-library", bookId: 4, changes });
    // the body as text: its keys in the order they went out
    expect(new TextDecoder().decode(replay.requests[0]?.body)).toBe(JSON.stringify({ changes, loaded_book_ids: [4] }));
  });

  it("sends a rating in Calibre's units, twice the stars", async () => {
    const { replay, writes } = await writesOver({ intercept: () => ({ status: 200, body: '{"3": {"rating": 8}}' }) });
    const result = await writes.setFields({ libraryId: "test-library", bookId: 3, changes: { rating: 4 } });
    expect(sentJson(replay)).toMatchObject([{ json: { changes: { rating: 8 } } }]);
    expect(result).toMatchObject({ ok: true, value: { rating: 4 } });
  });

  // #398: a custom rating column is in stars at the port, as /ajax/book now reads it
  it("sends a custom rating column in Calibre's units and reads every rating column back in stars", async () => {
    const answer = '{"3": {"#my_rating": 10, "#other_rating": 3, "#progress": 307}}';
    const { replay, writes } = await writesOver({ intercept: () => ({ status: 200, body: answer }) });
    const result = await writes.setFields({
      libraryId: "test-library",
      bookId: 3,
      changes: { "#my_rating": 5, "#progress": 8 },
      ratingColumns: ["#my_rating", "#other_rating"],
    });
    expect(sentJson(replay)).toMatchObject([{ json: { changes: { "#my_rating": 10, "#progress": 8 } } }]);
    expect(result).toEqual({ ok: true, value: { "#my_rating": 5, "#other_rating": 1.5, "#progress": 307 } });
  });

  it("sends a cleared custom rating as null", async () => {
    const { replay, writes } = await writesOver({ intercept: () => ({ status: 200, body: '{"3": {}}' }) });
    await writes.setFields({
      libraryId: "test-library",
      bookId: 3,
      changes: { "#my_rating": null },
      ratingColumns: ["#my_rating"],
    });
    expect(sentJson(replay)).toMatchObject([{ json: { changes: { "#my_rating": null } } }]);
  });

  it("encodes the Library ID in the target", async () => {
    const { replay, writes } = await writesOver({ intercept: () => ({ status: 200, body: '{"3": {"title": "T"}}' }) });
    await writes.setFields({ libraryId: "My Books", bookId: 3, changes: { title: "T" } });
    expect(replay.requests.map((r) => r.target)).toEqual(["/cdb/set-fields/3/My%20Books"]);
  });

  it("is write_access_denied with Calibre's reason when the server refuses writes (#31 recording)", async () => {
    const { writes } = await writesOver();
    const result = await writes.setFields({ libraryId: "test-library", bookId: 4, changes: { tags: ["probe"] } });
    expect(result).toMatchObject({
      ok: false,
      error: { code: "write_access_denied", reason: "Anonymous users are not allowed to make changes" },
    });
  });

  it("is write_unconfirmed, sent once, when the connection drops after the request", async () => {
    const { replay, writes } = await writesOver({ intercept: () => ({ drop: true }) });
    const result = await writes.setFields({ libraryId: "test-library", bookId: 3, changes: { tags: ["probe"] } });
    expect(result).toMatchObject({ ok: false, error: { code: "write_unconfirmed" } });
    expect(replay.requests).toHaveLength(1);
  });

  it("is bad_response when the answer holds no Book for the id", async () => {
    const { writes } = await writesOver({ intercept: () => ({ status: 200, body: '{"3": null}' }) });
    const result = await writes.setFields({ libraryId: "test-library", bookId: 3, changes: { tags: ["probe"] } });
    expect(result).toMatchObject({ ok: false, error: { code: "bad_response", status: 200 } });
  });

  it("reads Calibre's unset pubdate as empty", async () => {
    const { writes } = await writesOver({ intercept: () => ({ status: 200, body: '{"3": {"pubdate": "None"}}' }) });
    const result = await writes.setFields({ libraryId: "test-library", bookId: 3, changes: { pubdate: "" } });
    expect(result).toEqual({ ok: true, value: { pubdate: null } });
  });
  it("keeps a null pubdate null", async () => {
    const { writes } = await writesOver({ intercept: () => ({ status: 200, body: '{"3": {"pubdate": null}}' }) });
    expect(await writes.setFields({ libraryId: "test-library", bookId: 3, changes: { pubdate: "" } })).toEqual({
      ok: true,
      value: { pubdate: null },
    });
  });

  it("reads the year-101 sentinel of an older Library as an unset pubdate, keeps a real one", async () => {
    const body = '{"3": {"pubdate": "0101-01-01T00:00:00+00:00", "title": "0101-01-01"}}';
    const { writes } = await writesOver({ intercept: () => ({ status: 200, body }) });
    expect(await writes.setFields({ libraryId: "test-library", bookId: 3, changes: { pubdate: "" } })).toEqual({
      ok: true,
      value: { pubdate: null, title: "0101-01-01" },
    });
  });

  it("keeps the Fields and custom columns of the answer, as they are, and leaves out the rest", async () => {
    const body =
      '{"3": {"series_index": 2, "format_sizes": {"EPUB": 1}, "#shelf": "Desk", "rating": "x", "uuid": "u", "publisher": "P", "pubdate": "2020-01-01T00:00:00+00:00"}}';
    const { writes } = await writesOver({ intercept: () => ({ status: 200, body }) });
    expect(await writes.setFields({ libraryId: "test-library", bookId: 3, changes: { series_index: 2 } })).toEqual({
      ok: true,
      value: { series_index: 2, "#shelf": "Desk", rating: "x", publisher: "P", pubdate: "2020-01-01T00:00:00+00:00" },
    });
  });

  it("is bad_response for an answer that is not JSON, or not a 200", async () => {
    const notJson = await writesOver({ intercept: () => ({ status: 200, body: "<html>" }) });
    const notOk = await writesOver({ intercept: () => ({ status: 404, body: '{"3": {"title": "T"}}' }) });
    expect([
      await notJson.writes.setFields({ libraryId: "test-library", bookId: 3, changes: { title: "T" } }),
      await notOk.writes.setFields({ libraryId: "test-library", bookId: 3, changes: { title: "T" } }),
    ]).toMatchObject([
      { ok: false, error: { code: "bad_response", retryable: false, status: 200 } },
      { ok: false, error: { code: "bad_response", retryable: false, status: 404 } },
    ]);
  });
});

// add-book (#33) beyond the contract: what it sends, Calibre's 413 from the small-body-limit
// server's recording, and answers it cannot read.
describe("add-book over HTTP", () => {
  const probe = { name: "write-probe.epub", bytes: PROBE_EPUB };

  it("sends one POST of the file's bytes, the job id counting up per adapter, duplicates off", async () => {
    const { replay, writes } = await writesOver();
    await writes.addBook("test-library", probe, false);
    await writes.addBook("test-library", probe, false);
    expect(
      replay.requests.map((r) => ({
        method: r.method,
        target: r.target,
        contentType: r.contentType,
        bytes: r.body.length,
      })),
    ).toEqual([
      {
        method: "POST",
        target: "/cdb/add-book/1/n/write-probe.epub/test-library",
        contentType: "application/octet-stream",
        bytes: PROBE_EPUB.length,
      },
      {
        method: "POST",
        target: "/cdb/add-book/2/n/write-probe.epub/test-library",
        contentType: "application/octet-stream",
        bytes: PROBE_EPUB.length,
      },
    ]);
  });

  it("asks for duplicates with y, and encodes the file name and the Library ID", async () => {
    const body = '{"title": "T", "authors": ["A"], "id": "1", "book_id": 7}';
    const { replay, writes } = await writesOver({ intercept: () => ({ status: 200, body }) });
    const result = await writes.addBook("My Books", { name: "a b#?.pdf", bytes: PROBE_EPUB }, true);
    expect([replay.requests.map((r) => r.target), result]).toEqual([
      ["/cdb/add-book/1/y/a%20b%23%3F.pdf/My%20Books"],
      { ok: true, value: { added: true, bookId: 7, title: "T", authors: ["A"] } },
    ]);
  });

  it("is upload_too_large with Calibre's limit when the body is over it (#31 recording)", async () => {
    const { writes } = await writesOver();
    await writes.addBook("test-library", probe, false);
    await writes.addBook("test-library", probe, false);
    expect(await writes.addBook("test-library", probe, false)).toMatchObject({
      ok: false,
      error: {
        code: "upload_too_large",
        reason: "The entity sent with the request exceeds the maximum allowed bytes (1048).",
      },
    });
  });

  it.each([
    ["not JSON", "<html>"],
    ["neither a Book id nor duplicates", '{"title": "T", "authors": ["A"]}'],
    ["a Book id that is no number", '{"title": "T", "authors": ["A"], "book_id": "7"}'],
    ["duplicates that are no list", '{"title": "T", "authors": ["A"], "duplicates": "x"}'],
    ["an array", "[]"],
  ])("is bad_response for an answer that is %s", async (_, body) => {
    const { writes } = await writesOver({ intercept: () => ({ status: 200, body }) });
    expect(await writes.addBook("test-library", probe, false)).toMatchObject({
      ok: false,
      error: { code: "bad_response", retryable: false, status: 200 },
    });
  });

  it("is bad_response for an answer that is no 200", async () => {
    const { writes } = await writesOver({ intercept: () => ({ status: 404, body: "{}" }) });
    expect(await writes.addBook("test-library", probe, false)).toMatchObject({
      ok: false,
      error: { code: "bad_response", status: 404 },
    });
  });

  it("reads missing or odd title and author entries as empty, and keeps a duplicate's names", async () => {
    const body = '{"title": 3, "authors": ["A", 4], "duplicates": [{"title": "D"}, 5, {"authors": ["B"]}]}';
    const { writes } = await writesOver({ intercept: () => ({ status: 200, body }) });
    expect(await writes.addBook("test-library", probe, false)).toEqual({
      ok: true,
      value: {
        added: false,
        title: "",
        authors: ["A"],
        duplicates: [
          { title: "D", authors: [] },
          { title: "", authors: ["B"] },
        ],
      },
    });
  });
});

// delete-books (#34) beyond the contract: what it sends, and the answers that are not a Committed
// write or are one this server cannot read. Calibre moves the Books to its trash (#31 live probe).
describe("delete-books over HTTP", () => {
  it("sends one POST with no body for every id at once, the Library ID encoded", async () => {
    const { replay, writes } = await writesOver({ intercept: () => ({ status: 200, body: "{}" }) });
    await writes.deleteBooks("My Books", [3, 4]);
    expect(replay.requests.map((r) => ({ method: r.method, target: r.target, bytes: r.body.length }))).toEqual([
      { method: "POST", target: "/cdb/delete-books/3,4/My%20Books", bytes: 0 },
    ]);
  });

  it("is write_unconfirmed, sent once, when Calibre answers 500 (the trash can fail after the delete)", async () => {
    const { replay, writes } = await writesOver({ intercept: () => ({ status: 500, body: "Internal error" }) });
    const result = await writes.deleteBooks("test-library", [3]);
    expect([result, replay.requests.length]).toMatchObject([
      { ok: false, error: { code: "write_unconfirmed", retryable: false, status: 500 } },
      1,
    ]);
  });

  it("waits 10 seconds for the answer, then is write_unconfirmed after one request (ADR-0025)", async () => {
    const clock = new ManualClock();
    const replay = await startReplayServer({ intercept: () => clock.holdAndExpire() });
    started.push(replay);
    const settings = {
      serverUrl: replay.url,
      requestTimeoutMs: 1000,
      maxRetries: 2,
      retryBaseDelayMs: 1,
      totalDeadlineMs: 5000,
    };
    const { writes } = createContentServerPorts(settings, undefined, clock);
    expect(await writes.deleteBooks("test-library", [3])).toMatchObject({
      ok: false,
      error: { code: "write_unconfirmed" },
    });
    expect([clock.requested, replay.requests.length]).toEqual([[10_000], 1]);
  });

  it("is bad_response for a 404, as for a Library the Content Server does not serve", async () => {
    const { writes } = await writesOver({ intercept: () => ({ status: 404, body: "No library" }) });
    expect(await writes.deleteBooks("nolib", [3])).toMatchObject({
      ok: false,
      error: { code: "bad_response", retryable: false, status: 404 },
    });
  });
});

describe("add-book answers it cannot read, beyond the common shapes", () => {
  const probe = { name: "write-probe.epub", bytes: PROBE_EPUB };

  it.each([
    ["null", "null"],
    [
      "a Book id that is no number, with duplicates",
      '{"title": "T", "authors": ["A"], "book_id": "7", "duplicates": []}',
    ],
  ])("is bad_response for an answer that is %s", async (_, body) => {
    const { writes } = await writesOver({ intercept: () => ({ status: 200, body }) });
    expect(await writes.addBook("test-library", probe, false)).toMatchObject({
      ok: false,
      error: { code: "bad_response", retryable: false, status: 200 },
    });
  });

  it("is bad_response for a 2xx other than 200, even one naming the added Book", async () => {
    const body = '{"title": "T", "authors": ["A"], "book_id": 7}';
    const { writes } = await writesOver({ intercept: () => ({ status: 202, body }) });
    expect(await writes.addBook("test-library", probe, false)).toMatchObject({
      ok: false,
      error: { code: "bad_response", status: 202 },
    });
  });
});
