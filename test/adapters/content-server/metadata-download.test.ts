// Calibre's `/metadata-download` through the ContentServer adapter (#457): how a lookup is waited for,
// given up on and refused. The recorded answers are in the contract suite and here; the replies the
// recordings cannot have (a lookup still running, a failed job, an older Calibre) are hand-made from
// `srv/metadata_download.py` and the router's 404 of Calibre v9.20.0.
import { afterEach, describe, expect, it } from "vitest";
import { createContentServer } from "../../../src/adapters/content-server/content-server.js";
import type { LookupQuery } from "../../../src/domain/curation/metadata-lookup.js";
import { ManualClock } from "../../fakes/manual-clock.js";
import { LOOKUP_ABORTED, LOOKUP_BY_ISBN, LOOKUP_TOO_MANY } from "../../fakes/record-targets.js";
import { startReplayServer, type ReplayOptions, type ReplayServer } from "../../fakes/replay-server.js";

const started: ReplayServer[] = [];
afterEach(async () => {
  await Promise.all(started.splice(0).map((s) => s.close()));
});

const RUNNING = { body: '{"running": true}' };

/** Looks `query` up for Book `bookId` over the recordings, `intercept` answering first, on a ManualClock. */
async function lookUp(bookId: number, query: LookupQuery, intercept?: ReplayOptions["intercept"]) {
  const replay = await startReplayServer(intercept ? { intercept } : {});
  started.push(replay);
  const clock = new ManualClock();
  const settings = { serverUrl: replay.url, requestTimeoutMs: 1000, maxRetries: 0, retryBaseDelayMs: 1 };
  const server = createContentServer({ ...settings, totalDeadlineMs: 5000 }, undefined, clock);
  const startedAt = clock.now();
  const result = await server.lookupMetadata("test-library", bookId, query);
  return { result, waited: clock.now() - startedAt, slept: clock.slept, targets: replay.requests.map((r) => r.target) };
}

describe("waiting for a metadata lookup", () => {
  it("asks again every second while Calibre's sources run, and reads the answer that ends it", async () => {
    // the first two answers to the status of job 0 say it still runs; the third is the recording
    const { result, slept, targets } = await lookUp(14, LOOKUP_BY_ISBN, (target, attempt) =>
      target.startsWith("/metadata-download/status/0/") && attempt <= 2 ? RUNNING : undefined,
    );
    expect(result.ok && result.value.candidates).toHaveLength(2);
    expect(slept).toEqual([1000, 1000]);
    expect(targets).toEqual([
      "/metadata-download/start/14/test-library",
      "/metadata-download/status/0/test-library",
      "/metadata-download/status/0/test-library",
      "/metadata-download/status/0/test-library",
    ]);
  });

  it("aborts a lookup still running after 50 seconds and fails as timeout", async () => {
    // job 3 is the recorded aborted lookup: its status keeps running, its abort is recorded
    const { result, waited, targets } = await lookUp(10, LOOKUP_ABORTED, (target) =>
      target === "/metadata-download/status/3/test-library" ? RUNNING : undefined,
    );
    expect(result).toMatchObject({ ok: false, error: { code: "timeout", retryable: true } });
    expect(waited).toBe(50_000);
    expect(targets.at(-1)).toBe("/metadata-download/status/3/test-library?abort=1");
  });
});

describe("a metadata lookup Calibre does not answer with results", () => {
  it("is calibre_too_old, naming 9.19, on a Calibre without /metadata-download", async () => {
    // an older Calibre has no such route: its router answers 404 with an empty body
    const { result } = await lookUp(14, LOOKUP_BY_ISBN, () => ({ status: 404, body: "" }));
    expect(result).toMatchObject({ ok: false, error: { code: "calibre_too_old", retryable: false, needed: "9.19" } });
  });

  it("is a retryable server_error 429 while three lookups of this login run", async () => {
    const { result } = await lookUp(8, LOOKUP_TOO_MANY);
    expect(result).toMatchObject({ ok: false, error: { code: "server_error", retryable: true, status: 429 } });
  });

  it("is a 404 bad_response when Calibre no longer knows the lookup", async () => {
    // the recorded status of job 3 after its abort: Calibre forgot it
    const { result } = await lookUp(10, LOOKUP_ABORTED);
    expect(result).toMatchObject({ ok: false, error: { code: "bad_response", retryable: false, status: 404 } });
  });

  it("is a server_error with the traceback's last line when the lookup itself failed", async () => {
    const traceback = 'Traceback (most recent call last):\n  File "identify.py", line 1\nValueError: no sources\n';
    const failed = { body: JSON.stringify({ running: false, ok: false, was_aborted: false, traceback }) };
    const { result } = await lookUp(14, LOOKUP_BY_ISBN, (target) =>
      target.startsWith("/metadata-download/status/") ? failed : undefined,
    );
    expect(result).toMatchObject({
      ok: false,
      error: { code: "server_error", retryable: false, status: 200, reason: "ValueError: no sources" },
    });
  });

  it.each([
    ["no results", { running: false, ok: true, was_aborted: false, ignore_fields: [] }],
    ["a result that is no object", { running: false, ok: true, ignore_fields: [], results: ["SICP"] }],
    ["a title that is no string", { running: false, ok: true, ignore_fields: [], results: [{ title: 1 }] }],
  ])("is a bad_response for an answer with %s", async (_title, reply) => {
    const { result } = await lookUp(14, LOOKUP_BY_ISBN, (target) =>
      target.startsWith("/metadata-download/status/") ? { body: JSON.stringify(reply) } : undefined,
    );
    expect(result).toMatchObject({ ok: false, error: { code: "bad_response", retryable: false, status: 200 } });
  });
});
