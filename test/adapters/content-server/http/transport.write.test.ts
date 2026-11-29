// The transport's write send against the replay server (ADR-0025, "A write is sent once"): one
// attempt with the route's timeout, never retried, and its outcome a Committed write, a refusal with
// its code, or an Unconfirmed write. Error statuses are canned answers; a held request ends only
// through ManualClock.
import { afterEach, describe, expect, it } from "vitest";
import type { ContentServerSettings } from "../../../../src/app/ports/content-server.js";
import { createTransport, type TransportRequest } from "../../../../src/adapters/content-server/http/transport.js";
import type { ContentServerRetry } from "../../../../src/domain/content-server/content-server-retry.js";
import { ManualClock } from "../../../fakes/manual-clock.js";
import { PROBE_EPUB } from "../../../fakes/record-targets.js";
import { bodyHash } from "../../../fakes/recording.js";
import {
  digestCheck,
  startReplayServer,
  type Canned,
  type ReplayOptions,
  type ReplayServer,
} from "../../../fakes/replay-server.js";

const started: ReplayServer[] = [];
afterEach(async () => {
  await Promise.all(started.splice(0).map((s) => s.close()));
});

async function replay(options: ReplayOptions = {}): Promise<ReplayServer> {
  const server = await startReplayServer(options);
  started.push(server);
  return server;
}

/** A replay server that answers every POST with `canned`; GETs replay their recordings. */
const answeringWrites = (canned: Canned, options: ReplayOptions = {}): Promise<ReplayServer> =>
  replay({ ...options, intercept: (_target, _attempt, method) => (method === "POST" ? canned : undefined) });

const SET_FIELDS: TransportRequest = {
  method: "POST",
  target: "/cdb/set-fields/3/test-library",
  body: { json: { changes: { tags: ["probe"] }, loaded_book_ids: [3] } },
};
const SET_FIELDS_HASH = bodyHash({ json: { changes: { tags: ["probe"] }, loaded_book_ids: [3] } });

/** The route's timeout for set-fields (ADR-0025). */
const WRITE_TIMEOUT_MS = 10_000;

const login = { scheme: "digest", username: "reader", password: "pw" } as const;
const credentials = { username: "reader", password: "pw" };

interface Harness {
  events: ContentServerRetry[];
  clock: ManualClock;
  transport: ReturnType<typeof createTransport>;
}

/** A transport over `serverUrl` whose retries would be generous, so a retry would show. */
function harness(serverUrl: string, extra: Partial<ContentServerSettings> = {}, clock = new ManualClock()): Harness {
  const events: ContentServerRetry[] = [];
  const log = { contentServerRetry: (e: ContentServerRetry) => events.push(e), contentServerGaveUp: () => undefined };
  const settings = { serverUrl, requestTimeoutMs: 1000, maxRetries: 3, retryBaseDelayMs: 1, totalDeadlineMs: 5000 };
  const transport = createTransport({ ...settings, ...extra }, log, clock);
  return { events, clock, transport };
}

const unconfirmed = (url: string, status?: number) => ({
  ok: false,
  error:
    status === undefined
      ? { code: "write_unconfirmed", retryable: false, url }
      : { code: "write_unconfirmed", retryable: false, url, status },
});

describe("a Committed write", () => {
  it("returns Calibre's 2xx answer after exactly one request with the write's method and body hash", async () => {
    const server = await answeringWrites({ status: 200, body: '{"3":{"tags":["probe"]}}' });
    const outcome = await harness(server.url).transport.write(SET_FIELDS, WRITE_TIMEOUT_MS);
    expect(outcome.ok && [outcome.value.status, outcome.value.text]).toEqual([200, '{"3":{"tags":["probe"]}}']);
    expect(server.requests.map((r) => [r.method, r.target, r.bodyHash])).toEqual([
      ["POST", "/cdb/set-fields/3/test-library", SET_FIELDS_HASH],
    ]);
  });
});

describe("a write refused before Calibre applied it", () => {
  it("is unreachable when nothing listens at the URL", async () => {
    const server = await replay();
    const { url } = server;
    await server.close();
    expect(await harness(url).transport.write(SET_FIELDS, WRITE_TIMEOUT_MS)).toEqual({
      ok: false,
      error: { code: "unreachable", retryable: true, url },
    });
  });

  // `.invalid` never resolves (RFC 6761), so the request cannot have left this machine.
  it("is unreachable when the server name does not resolve", async () => {
    const url = "http://calibre.invalid:8080";
    expect(await harness(url).transport.write(SET_FIELDS, WRITE_TIMEOUT_MS)).toEqual({
      ok: false,
      error: { code: "unreachable", retryable: true, url },
    });
  });

  it("is write_access_denied with Calibre's reason on a 403", async () => {
    const server = await answeringWrites({ status: 403, body: "Forbidden: read-only user" });
    expect(await harness(server.url).transport.write(SET_FIELDS, WRITE_TIMEOUT_MS)).toEqual({
      ok: false,
      error: { code: "write_access_denied", retryable: false, url: server.url, reason: "Forbidden: read-only user" },
    });
    expect(server.requests).toHaveLength(1);
  });

  it("is upload_too_large with Calibre's text on a 413", async () => {
    const reason = "The entity sent with the request exceeds the maximum allowed bytes (524288000).";
    const server = await answeringWrites({ status: 413, body: reason });
    expect(await harness(server.url).transport.write(SET_FIELDS, WRITE_TIMEOUT_MS)).toEqual({
      ok: false,
      error: { code: "upload_too_large", retryable: false, url: server.url, reason },
    });
  });

  it("shortens Calibre's reason to 300 characters, without its surrounding whitespace", async () => {
    const server = await answeringWrites({ status: 403, body: `\n  ${"x".repeat(400)}` });
    const outcome = await harness(server.url).transport.write(SET_FIELDS, WRITE_TIMEOUT_MS);
    expect(!outcome.ok && outcome.error.code === "write_access_denied" && outcome.error.reason).toBe("x".repeat(300));
  });

  it("hands back an unclassified 4xx as the answer, for the route to read", async () => {
    const server = await answeringWrites({ status: 404, body: "No book with id: 99" });
    const outcome = await harness(server.url).transport.write(SET_FIELDS, WRITE_TIMEOUT_MS);
    expect(outcome.ok && [outcome.value.status, outcome.value.text]).toEqual([404, "No book with id: 99"]);
  });
});

/** What a banned address gets, for the configured user. */
const refusal = (url: string) => ({
  ok: false,
  error: { code: "login_refused", retryable: false, url, username: "reader", banned: true },
});

// Calibre bans an address after repeated login failures (`ban_for`): every route answers 403.
describe("a 403 for too many failed logins", () => {
  const banned = { status: 403, body: "Too many login attempts" };

  it("is login_refused for a write", async () => {
    const server = await answeringWrites(banned);
    const { transport } = harness(server.url, credentials);
    expect(await transport.write(SET_FIELDS, WRITE_TIMEOUT_MS)).toEqual(refusal(server.url));
  });

  it("is login_refused for a GET", async () => {
    const server = await replay({ intercept: () => banned });
    const { transport } = harness(server.url, credentials);
    expect(await transport.read({ method: "GET", target: "/ajax/library-info" })).toEqual(refusal(server.url));
  });

  it("is login_refused with no user named when no login is configured", async () => {
    const server = await answeringWrites(banned);
    const outcome = await harness(server.url).transport.write(SET_FIELDS, WRITE_TIMEOUT_MS);
    expect(outcome).toEqual({
      ok: false,
      error: { code: "login_refused", retryable: false, url: server.url, username: "", banned: true },
    });
  });

  // A Book whose text holds the phrase is no ban: only a 403 is.
  it("is the answer when a 2xx body merely contains the phrase", async () => {
    const server = await answeringWrites({ status: 200, body: '{"title":"Too many login attempts"}' });
    const outcome = await harness(server.url, credentials).transport.write(SET_FIELDS, WRITE_TIMEOUT_MS);
    expect(outcome.ok && outcome.value.status).toBe(200);
  });
});

describe("an Unconfirmed write", () => {
  it("is write_unconfirmed on a 500, after one request and with no retry in the Server log", async () => {
    const server = await answeringWrites({ status: 500 });
    const { transport, events } = harness(server.url);
    expect(await transport.write(SET_FIELDS, WRITE_TIMEOUT_MS)).toEqual(unconfirmed(server.url, 500));
    expect(server.requests).toHaveLength(1);
    expect(events).toEqual([]);
  });

  it("is write_unconfirmed when the request is held past the route's timeout, after one request", async () => {
    const clock = new ManualClock();
    const server = await replay({ intercept: () => clock.holdAndExpire() });
    const h = harness(server.url, {}, clock);
    expect(await h.transport.write(SET_FIELDS, WRITE_TIMEOUT_MS)).toEqual(unconfirmed(server.url));
    expect(h.clock.requested).toEqual([WRITE_TIMEOUT_MS]);
    expect(server.requests).toHaveLength(1);
    expect(h.events).toEqual([]);
  });

  it("is write_unconfirmed when the connection drops after the request was sent", async () => {
    const server = await answeringWrites({ drop: true });
    const { transport, events } = harness(server.url);
    expect(await transport.write(SET_FIELDS, WRITE_TIMEOUT_MS)).toEqual(unconfirmed(server.url));
    expect(server.requests).toHaveLength(1);
    expect(events).toEqual([]);
  });

  // No cancel signal reaches a write: it may already be a Committed write, so only its timeout ends it.
  it("stays in flight until its own timeout fires", async () => {
    const server = await answeringWrites({ hold: true });
    const { transport, clock } = harness(server.url);
    let settled = false;
    const outcome = transport.write(SET_FIELDS, WRITE_TIMEOUT_MS).finally(() => {
      settled = true;
    });
    await expect.poll(() => server.requests.length).toBe(1);
    expect(settled).toBe(false);
    clock.expire();
    expect(await outcome).toEqual(unconfirmed(server.url));
  });
});

describe("the login on a write", () => {
  it("answers a 401 challenge once, with a digest of POST:<uri>", async () => {
    const server = await replay({
      login,
      // the first request falls through to the recorded challenge; the logged-in one is answered
      intercept: (_target, attempt) => (attempt === 2 ? { body: "{}" } : undefined),
    });
    const { transport } = harness(server.url, credentials);
    const outcome = await transport.write(SET_FIELDS, WRITE_TIMEOUT_MS);
    expect(outcome.ok && outcome.value.status).toBe(200);
    expect(server.requests.map((r) => r.authorization === undefined)).toEqual([true, false]);
    const header = server.requests[1]?.authorization ?? "";
    const nonce = /nonce="([^"]+)"/.exec(header)?.[1] ?? "";
    expect(digestCheck("POST")(header, login, nonce)).toBe(true);
  });

  it("sends the Authorization header on the first request when the scheme is already known", async () => {
    const server = await answeringWrites({ body: "{}" }, { login });
    const { transport } = harness(server.url, credentials);
    await transport.read({ method: "GET", target: "/ajax/library-info" });
    const outcome = await transport.write(SET_FIELDS, WRITE_TIMEOUT_MS);
    expect(outcome.ok && outcome.value.status).toBe(200);
    const writes = server.requests.filter((r) => r.method === "POST");
    expect(writes).toHaveLength(1);
    expect(writes[0]?.authorization).toMatch(/^Digest /);
  });
});

// The answers #31 recorded from Calibre 9.19 (WRITE_TARGETS in test/fakes/record-targets.ts).
describe("a write Calibre answered in the recordings", () => {
  it("is a Committed write with the stored Book", async () => {
    const server = await replay();
    const outcome = await harness(server.url).transport.write(SET_FIELDS, WRITE_TIMEOUT_MS);
    expect(outcome.ok && [outcome.value.status, JSON.parse(outcome.value.text)]).toEqual([
      200,
      { "3": expect.objectContaining({ tags: ["probe"] }) },
    ]);
  });

  it("is write_access_denied with the reason Calibre gives an anonymous write", async () => {
    const server = await replay();
    const refused: TransportRequest = {
      method: "POST",
      target: "/cdb/set-fields/4/test-library",
      body: { json: { changes: { tags: ["probe"] }, loaded_book_ids: [4] } },
    };
    expect(await harness(server.url).transport.write(refused, WRITE_TIMEOUT_MS)).toEqual({
      ok: false,
      error: {
        code: "write_access_denied",
        retryable: false,
        url: server.url,
        reason: "Anonymous users are not allowed to make changes",
      },
    });
  });

  it("is upload_too_large with the limit Calibre names", async () => {
    const server = await replay();
    const upload: TransportRequest = {
      method: "POST",
      target: "/cdb/add-book/3/n/write-probe.epub/test-library",
      body: { bytes: PROBE_EPUB },
    };
    expect(await harness(server.url).transport.write(upload, WRITE_TIMEOUT_MS)).toEqual({
      ok: false,
      error: {
        code: "upload_too_large",
        retryable: false,
        url: server.url,
        reason: "The entity sent with the request exceeds the maximum allowed bytes (1048).",
      },
    });
  });
});
