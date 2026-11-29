// The Content Server transport against the replay server (ADR-0025): a method and a body reach
// Calibre as sent, and the digest login hashes the request's own method.
import { afterEach, describe, expect, it } from "vitest";
import type { ContentServerSettings } from "../../../../src/app/ports/content-server.js";
import { createTransport } from "../../../../src/adapters/content-server/http/transport.js";
import { digestCheck, startReplayServer, type ReplayOptions, type ReplayServer } from "../../../fakes/replay-server.js";

const started: ReplayServer[] = [];
afterEach(async () => {
  await Promise.all(started.splice(0).map((s) => s.close()));
});

async function replay(options?: ReplayOptions): Promise<ReplayServer> {
  const server = await startReplayServer(options);
  started.push(server);
  return server;
}

const NO_LOG = { contentServerRetry: () => undefined, contentServerGaveUp: () => undefined };

function transportFor(serverUrl: string, login: Partial<ContentServerSettings> = {}) {
  const settings = { serverUrl, requestTimeoutMs: 1000, maxRetries: 2, retryBaseDelayMs: 1, totalDeadlineMs: 5000 };
  return createTransport({ ...settings, ...login }, NO_LOG, (ms) => AbortSignal.timeout(ms));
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
  const login = { scheme: "digest", username: "reader", password: "pw" } as const;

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
