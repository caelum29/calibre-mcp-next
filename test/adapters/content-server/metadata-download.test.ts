// Calibre's `/metadata-download` through the ContentServer adapter (#457): how a lookup is waited for,
// given up on and refused. The recorded answers are in the contract suite and here; the replies the
// recordings cannot have (a lookup still running, a failed job, an older Calibre) are hand-made from
// `srv/metadata_download.py` and the router's 404 of Calibre v9.20.0.
import { afterEach, describe, expect, it } from "vitest";
import { createContentServer } from "../../../src/adapters/content-server/content-server.js";
import type { LookupQuery } from "../../../src/domain/curation/metadata-lookup.js";
import type { JsonObject } from "../../../src/domain/kernel/json.js";
import { ManualClock } from "../../fakes/manual-clock.js";
import { LOOKUP_ABORTED, LOOKUP_BY_ISBN, LOOKUP_TOO_MANY } from "../../fakes/record-targets.js";
import { startReplayServer, type ReplayOptions, type ReplayServer } from "../../fakes/replay-server.js";
import type { Canned } from "../../fakes/replay-server.js";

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

/** The adapter's answer when the start and status routes answer `start` and `status`; one retry of a read. */
async function answered(start: Canned, status: Canned = { body: '{"running": true}' }) {
  const replay = await startReplayServer({
    intercept: (target) => (target.startsWith("/metadata-download/start/") ? start : status),
  });
  started.push(replay);
  const settings = { serverUrl: replay.url, requestTimeoutMs: 1000, maxRetries: 1, retryBaseDelayMs: 1 };
  const server = createContentServer({ ...settings, totalDeadlineMs: 5000 }, undefined, new ManualClock());
  const result = await server.lookupMetadata("test-library", 14, { title: "T" });
  return { result, targets: replay.requests.map((r) => r.target) };
}

const JOB = { body: '{"job_id": 7}' };

/** A finished lookup's answer holding `results`. */
const finished = (...results: unknown[]): Canned => ({
  body: JSON.stringify({ running: false, ok: true, was_aborted: false, ignore_fields: [], results }),
});

describe("reading Calibre's answers to a metadata lookup (#457 survivors)", () => {
  it("sends only the parts of the query it has, as JSON", async () => {
    const replay = await startReplayServer({ intercept: () => ({ status: 404, body: "" }) });
    started.push(replay);
    const settings = { serverUrl: replay.url, requestTimeoutMs: 1000, maxRetries: 0, retryBaseDelayMs: 1 };
    await createContentServer({ ...settings, totalDeadlineMs: 5000 }).lookupMetadata("My Books", 3, {
      authors: ["A. Author"],
    });
    expect(replay.requests.map((r) => [r.method, r.target, new TextDecoder().decode(r.body)])).toEqual([
      ["POST", "/metadata-download/start/3/My%20Books", '{"authors":["A. Author"]}'],
    ]);
  });

  it("does not send a start again after a 5xx: Calibre may have started the job", async () => {
    const { result, targets } = await answered({ status: 503, body: "" });
    expect(result).toMatchObject({ ok: false, error: { code: "server_error", retryable: true, status: 503 } });
    expect(targets).toHaveLength(1);
  });

  it("asks for a status again after a 5xx, as any read", async () => {
    let polls = 0;
    const replay = await startReplayServer({
      intercept: (target) => {
        if (target.startsWith("/metadata-download/start/")) return JOB;
        polls += 1;
        return polls === 1 ? { status: 503, body: "" } : finished({ title: "T" });
      },
    });
    started.push(replay);
    const settings = { serverUrl: replay.url, requestTimeoutMs: 1000, maxRetries: 1, retryBaseDelayMs: 1 };
    const server = createContentServer({ ...settings, totalDeadlineMs: 5000 }, undefined, new ManualClock());
    const result = await server.lookupMetadata("test-library", 14, { title: "T" });
    expect(result).toEqual({ ok: true, value: { candidates: [{ title: "T" }], ignoredFields: [] } });
  });

  it.each<[string, Canned]>([
    ["an empty body", { status: 200, body: "" }],
    ["no JSON", { body: "job 7" }],
    ["JSON null", { body: "null" }],
    ["a JSON list", { body: "[7]" }],
    ["a job id that is text", { body: '{"job_id": "7"}' }],
    ["a job id that is no integer", { body: '{"job_id": 7.5}' }],
    ["a job id with another status", { status: 202, body: '{"job_id": 7}' }],
  ])("is a bad_response when the start answers %s", async (_title, start) => {
    const { result } = await answered(start);
    expect(result).toMatchObject({ ok: false, error: { code: "bad_response", retryable: false } });
  });

  it("is calibre_too_old for a 404 whose body is only white space", async () => {
    const { result } = await answered({ status: 404, body: "\n" });
    expect(result).toMatchObject({ ok: false, error: { code: "calibre_too_old" } });
  });

  it("is a retryable server_error 500 when the start fails in Calibre", async () => {
    const { result } = await answered({ status: 500, body: "" });
    expect(result).toMatchObject({ ok: false, error: { code: "server_error", retryable: true, status: 500 } });
  });

  it("is write_access_denied when the status is refused", async () => {
    const { result } = await answered(JOB, { status: 403, body: "No permission" });
    expect(result).toMatchObject({ ok: false, error: { code: "write_access_denied", reason: "No permission" } });
  });

  it("is a bad_response for a status with results under another HTTP status", async () => {
    const { result } = await answered(JOB, { ...finished({ title: "T" }), status: 202 });
    expect(result).toMatchObject({ ok: false, error: { code: "bad_response", status: 202 } });
  });

  it.each<[string, JsonObject, string]>([
    ["Calibre aborted it", { was_aborted: true }, "Calibre aborted the metadata lookup"],
    ["it failed without a traceback", { was_aborted: false }, "the metadata lookup failed"],
    ["its traceback ends in blank lines", { traceback: "Traceback\nOSError: offline\n  \n" }, "OSError: offline"],
  ])("is a server_error naming why when %s", async (_title, fields, reason) => {
    const { result } = await answered(JOB, { body: JSON.stringify({ running: false, ok: false, ...fields }) });
    expect(result).toMatchObject({ ok: false, error: { code: "server_error", retryable: false, reason } });
  });

  it("gives a candidate only the Fields Calibre sent, no key for the others", async () => {
    const { result } = await answered(JOB, finished({ title: "T" }));
    expect(result.ok && result.value.candidates).toStrictEqual([{ title: "T" }]);
  });

  it("reads a series with its number, and number 1 when a source gave none", async () => {
    const { result } = await answered(
      JOB,
      finished({ series: "Sherlock Holmes", series_index: 2.5 }, { series: "Sherlock Holmes" }),
    );
    expect(result.ok && result.value.candidates).toStrictEqual([
      { series: { name: "Sherlock Holmes", index: 2.5 } },
      { series: { name: "Sherlock Holmes", index: 1 } },
    ]);
  });

  it.each<[string, unknown]>([
    ["null", null],
    ["a series number that is text", { series: "S", series_index: "2" }],
    ["authors that are one string", { authors: "A. Author" }],
    ["an author that is no string", { authors: ["A. Author", 1] }],
    ["identifiers that are a list", { identifiers: ["isbn"] }],
    ["an identifier that is no string", { identifiers: { amazon: "0262510871", isbn: 9_780_262_510_875 } }],
  ])("is a bad_response for a result that is %s", async (_title, result) => {
    const { result: lookup } = await answered(JOB, finished(result));
    expect(lookup).toMatchObject({ ok: false, error: { code: "bad_response", status: 200 } });
  });
});
