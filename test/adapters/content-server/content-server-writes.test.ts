// The set-fields adapter beyond the contract: what it sends (one POST, Calibre's rating units,
// the Book in loaded_book_ids), a refusal from the read-only server's recording, and an answer
// it cannot read. Everything replays from the replay server.
import { afterEach, describe, expect, it } from "vitest";
import { createContentServerPorts } from "../../../src/adapters/content-server/content-server-writes.js";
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
    await writes.setFields("test-library", 3, { tags: ["probe"] });
    expect(sentJson(replay)).toEqual([
      {
        method: "POST",
        target: "/cdb/set-fields/3/test-library",
        json: { changes: { tags: ["probe"] }, loaded_book_ids: [3] },
      },
    ]);
  });

  it("sends a rating in Calibre's units, twice the stars", async () => {
    const { replay, writes } = await writesOver({ intercept: () => ({ status: 200, body: '{"3": {"rating": 8}}' }) });
    const result = await writes.setFields("test-library", 3, { rating: 4 });
    expect(sentJson(replay)).toMatchObject([{ json: { changes: { rating: 8 } } }]);
    expect(result).toMatchObject({ ok: true, value: { rating: 4 } });
  });

  it("encodes the Library ID in the target", async () => {
    const { replay, writes } = await writesOver({ intercept: () => ({ status: 200, body: '{"3": {"title": "T"}}' }) });
    await writes.setFields("My Books", 3, { title: "T" });
    expect(replay.requests.map((r) => r.target)).toEqual(["/cdb/set-fields/3/My%20Books"]);
  });

  it("is write_access_denied with Calibre's reason when the server refuses writes (#31 recording)", async () => {
    const { writes } = await writesOver();
    const result = await writes.setFields("test-library", 4, { tags: ["probe"] });
    expect(result).toMatchObject({
      ok: false,
      error: { code: "write_access_denied", reason: "Anonymous users are not allowed to make changes" },
    });
  });

  it("is write_unconfirmed, sent once, when the connection drops after the request", async () => {
    const { replay, writes } = await writesOver({ intercept: () => ({ drop: true }) });
    const result = await writes.setFields("test-library", 3, { tags: ["probe"] });
    expect(result).toMatchObject({ ok: false, error: { code: "write_unconfirmed" } });
    expect(replay.requests).toHaveLength(1);
  });

  it("is bad_response when the answer holds no Book for the id", async () => {
    const { writes } = await writesOver({ intercept: () => ({ status: 200, body: '{"3": null}' }) });
    const result = await writes.setFields("test-library", 3, { tags: ["probe"] });
    expect(result).toMatchObject({ ok: false, error: { code: "bad_response", status: 200 } });
  });

  it("reads Calibre's unset pubdate as empty", async () => {
    const { writes } = await writesOver({ intercept: () => ({ status: 200, body: '{"3": {"pubdate": "None"}}' }) });
    const result = await writes.setFields("test-library", 3, { pubdate: "" });
    expect(result).toEqual({ ok: true, value: { pubdate: null } });
  });
  it("keeps a null pubdate null", async () => {
    const { writes } = await writesOver({ intercept: () => ({ status: 200, body: '{"3": {"pubdate": null}}' }) });
    expect(await writes.setFields("test-library", 3, { pubdate: "" })).toEqual({ ok: true, value: { pubdate: null } });
  });

  it("reads the year-101 sentinel of an older Library as an unset pubdate, keeps a real one", async () => {
    const body = '{"3": {"pubdate": "0101-01-01T00:00:00+00:00", "title": "0101-01-01"}}';
    const { writes } = await writesOver({ intercept: () => ({ status: 200, body }) });
    expect(await writes.setFields("test-library", 3, { pubdate: "" })).toEqual({
      ok: true,
      value: { pubdate: null, title: "0101-01-01" },
    });
  });

  it("keeps the Fields and custom columns of the answer, as they are, and leaves out the rest", async () => {
    const body =
      '{"3": {"series_index": 2, "format_sizes": {"EPUB": 1}, "#shelf": "Desk", "rating": "x", "uuid": "u", "publisher": "P", "pubdate": "2020-01-01T00:00:00+00:00"}}';
    const { writes } = await writesOver({ intercept: () => ({ status: 200, body }) });
    expect(await writes.setFields("test-library", 3, { series_index: 2 })).toEqual({
      ok: true,
      value: { series_index: 2, "#shelf": "Desk", rating: "x", publisher: "P", pubdate: "2020-01-01T00:00:00+00:00" },
    });
  });

  it("is bad_response for an answer that is not JSON, or not a 200", async () => {
    const notJson = await writesOver({ intercept: () => ({ status: 200, body: "<html>" }) });
    const notOk = await writesOver({ intercept: () => ({ status: 404, body: '{"3": {"title": "T"}}' }) });
    expect([
      await notJson.writes.setFields("test-library", 3, { title: "T" }),
      await notOk.writes.setFields("test-library", 3, { title: "T" }),
    ]).toMatchObject([
      { ok: false, error: { code: "bad_response", retryable: false, status: 200 } },
      { ok: false, error: { code: "bad_response", retryable: false, status: 404 } },
    ]);
  });
});
