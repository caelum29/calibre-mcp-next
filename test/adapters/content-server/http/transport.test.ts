// The Content Server transport against the replay server (ADR-0025): a method and a body reach
// Calibre as sent, and the digest login hashes the request's own method.
import { afterEach, describe, expect, it } from "vitest";
import type { ContentServerSettings } from "../../../../src/app/ports/content-server.js";
import { realClock } from "../../../../src/adapters/content-server/http/clock.js";
import { createTransport } from "../../../../src/adapters/content-server/http/transport.js";
import { bodyHash, type Recording, type RequestBody } from "../../../fakes/recording.js";
import { digestCheck, startReplayServer, type ReplayOptions, type ReplayServer } from "../../../fakes/replay-server.js";

const started: ReplayServer[] = [];
afterEach(async () => {
  await Promise.all(started.splice(0).map((s) => s.close()));
});

// The replay server answers a POST only from a recording of that body (ADR-0025, #190), so the
// POST bodies these tests send get hand-made answers next to the committed GET recording.
const POSTED: RequestBody[] = [
  { json: { changes: { tags: ["probe"] } } },
  { json: {} },
  { bytes: new Uint8Array([0, 255, 13, 10, 128]) },
];
const POST_ANSWERS: Recording[] = POSTED.map((body) => ({
  method: "POST",
  target: "/ajax/library-info",
  request: "json" in body ? { json: body.json } : { sha256: bodyHash(body) },
  status: 200,
  headers: { "content-type": "application/json" },
  json: {},
}));

async function replay(options: ReplayOptions = {}): Promise<ReplayServer> {
  const server = await startReplayServer({ extraRecordings: POST_ANSWERS, ...options });
  started.push(server);
  return server;
}

const login = { scheme: "digest", username: "reader", password: "pw" } as const;

const NO_LOG = { contentServerRetry: () => undefined, contentServerGaveUp: () => undefined };

function transportFor(serverUrl: string, login: Partial<ContentServerSettings> = {}) {
  const settings = { serverUrl, requestTimeoutMs: 1000, maxRetries: 2, retryBaseDelayMs: 1, totalDeadlineMs: 5000 };
  return createTransport({ ...settings, ...login }, NO_LOG, realClock);
}

describe("a request with a body", () => {
  it("sends a POST with a JSON body as application/json", async () => {
    const server = await replay();
    const outcome = await transportFor(server.url).read({
      method: "POST",
      target: "/ajax/library-info",
      body: { json: { changes: { tags: ["probe"] } } },
    });
    expect(outcome.ok && outcome.value.status).toBe(200);
    expect(server.requests).toHaveLength(1);
    const [sent] = server.requests;
    expect(sent?.method).toBe("POST");
    expect(sent?.contentType).toBe("application/json");
    expect(new TextDecoder().decode(sent?.body)).toBe('{"changes":{"tags":["probe"]}}');
  });

  it("sends a POST with a binary body as its bytes, untouched", async () => {
    const server = await replay();
    const bytes = new Uint8Array([0, 255, 13, 10, 128]);
    const outcome = await transportFor(server.url).read({
      method: "POST",
      target: "/ajax/library-info",
      body: { bytes },
    });
    expect(outcome.ok && outcome.value.status).toBe(200);
    const [sent] = server.requests;
    expect(sent?.method).toBe("POST");
    expect(sent?.contentType).toBe("application/octet-stream");
    expect([...(sent?.body ?? [])]).toEqual([0, 255, 13, 10, 128]);
  });

  it("sends a GET with no body and no content type", async () => {
    const server = await replay();
    await transportFor(server.url).read({ method: "GET", target: "/ajax/library-info" });
    const [sent] = server.requests;
    expect(sent?.method).toBe("GET");
    expect(sent?.contentType).toBeUndefined();
    expect(sent?.body).toHaveLength(0);
  });
});

describe("a digest login on a POST", () => {
  it("answers one 401 challenge, then hashes POST:<uri> into the header Calibre accepts", async () => {
    const server = await replay({ login });
    const transport = transportFor(server.url, { username: "reader", password: "pw" });
    const outcome = await transport.read({ method: "POST", target: "/ajax/library-info", body: { json: {} } });
    expect(outcome.ok && outcome.value.status).toBe(200);
    expect(transport.authScheme()).toBe("digest");
    expect(server.requests.map((r) => [r.method, r.authorization === undefined])).toEqual([
      ["POST", true],
      ["POST", false],
    ]);
    const header = server.requests[1]?.authorization ?? "";
    const nonce = /nonce="([^"]+)"/.exec(header)?.[1] ?? "";
    expect(header).toContain('uri="/ajax/library-info"');
    expect(digestCheck("POST")(header, login, nonce)).toBe(true);
    expect(digestCheck("GET")(header, login, nonce)).toBe(false);
  });

  it("keeps one login for a GET after a POST: no second challenge", async () => {
    const server = await replay({ login });
    const transport = transportFor(server.url, { username: "reader", password: "pw" });
    await transport.read({ method: "POST", target: "/ajax/library-info", body: { json: {} } });
    const outcome = await transport.read({ method: "GET", target: "/ajax/library-info" });
    expect(outcome.ok && outcome.value.status).toBe(200);
    expect(server.requests).toHaveLength(3);
  });
});

const FRESH = 'Digest realm="calibre", nonce="fresh", algorithm="MD5", qop="auth"';

/** A replay server whose third request to a target answers 401 with `challenge`. */
const challengeOnThird = (challenge: string): ReplayOptions => ({
  login,
  intercept: (_target, attempt) => {
    if (attempt === 3) return { status: 401, headers: { "www-authenticate": challenge } };
    // what the fresh nonce opens, once the transport answers the new challenge
    return attempt === 4 ? { body: "{}" } : undefined;
  },
});

describe("the login state", () => {
  it("answers a stale nonce with a new digest session instead of refusing the login", async () => {
    const server = await replay(challengeOnThird(`${FRESH}, stale=true`));
    const transport = transportFor(server.url, { username: "reader", password: "pw" });
    await transport.read({ method: "GET", target: "/ajax/library-info" });
    const outcome = await transport.read({ method: "GET", target: "/ajax/library-info" });
    expect(outcome.ok && outcome.value.status).toBe(200);
    const retried = server.requests[3]?.authorization ?? "";
    expect(retried).toContain('nonce="fresh"');
    expect(retried).toContain("nc=00000001");
  });

  it("refuses the login when a header it sent is challenged again without stale", async () => {
    const server = await replay(challengeOnThird(FRESH));
    const transport = transportFor(server.url, { username: "reader", password: "pw" });
    await transport.read({ method: "GET", target: "/ajax/library-info" });
    expect(await transport.read({ method: "GET", target: "/ajax/library-info" })).toEqual({
      ok: false,
      error: { code: "login_refused", retryable: false, url: server.url, username: "reader" },
    });
    expect(server.requests).toHaveLength(3);
  });

  it("logs in only with both a username and a password", async () => {
    const server = await replay({ login });
    const outcome = await transportFor(server.url, { username: "reader" }).read({
      method: "GET",
      target: "/ajax/library-info",
    });
    expect(outcome).toEqual({ ok: false, error: { code: "login_required", retryable: false, url: server.url } });
  });
});

describe("reads", () => {
  it("retries a 5xx to a POST read, as to a GET", async () => {
    const server = await replay({ intercept: (_t, attempt) => (attempt === 1 ? { status: 503 } : undefined) });
    const outcome = await transportFor(server.url).read({
      method: "POST",
      target: "/ajax/library-info",
      body: { json: {} },
    });
    expect(outcome.ok && outcome.value.status).toBe(200);
    expect(server.requests.map((r) => r.method)).toEqual(["POST", "POST"]);
  });

  // A read is safe to repeat, so a dropped connection is retried where a write's would be unconfirmed.
  it("retries a read whose connection dropped, then gives up as unreachable", async () => {
    const server = await replay({ intercept: () => ({ drop: true }) });
    expect(await transportFor(server.url).read({ method: "GET", target: "/ajax/library-info" })).toEqual({
      ok: false,
      error: { code: "unreachable", retryable: true, url: server.url },
    });
    expect(server.requests).toHaveLength(3);
  });

  it("names the server without the trailing slashes of its configured URL", async () => {
    const server = await replay();
    expect(transportFor(`${server.url}//`).url).toBe(server.url);
  });
});

describe("a fetch that fails before it sends", () => {
  // fetch refuses a URL with a login in it by a TypeError with no cause: no answer, never a crash
  it("is unreachable when fetch throws without a cause", async () => {
    const server = await replay();
    const url = server.url.replace("http://", "http://u:p@");
    expect(await transportFor(url).read({ method: "GET", target: "/ajax/library-info" })).toEqual({
      ok: false,
      error: { code: "unreachable", retryable: true, url },
    });
    expect(server.requests).toEqual([]);
  });
});
