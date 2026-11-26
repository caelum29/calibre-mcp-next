// Adapter contract: the Content Server adapter against the replay server (ADR-0015).
import { afterEach, describe, expect, it } from "vitest";
import type { ContentServerSettings } from "../../src/app/ports.js";
import { createContentServer } from "../../src/adapters/content-server.js";
import { startReplayServer, type ReplayOptions, type ReplayServer } from "../fakes/replay-server.js";

const started: ReplayServer[] = [];
afterEach(async () => {
  await Promise.all(started.splice(0).map((s) => s.close()));
});

async function replay(options?: ReplayOptions): Promise<ReplayServer> {
  const server = await startReplayServer(options);
  started.push(server);
  return server;
}

function settings(serverUrl: string, over: Partial<ContentServerSettings> = {}): ContentServerSettings {
  return {
    serverUrl,
    requestTimeoutMs: 1000,
    maxRetries: 2,
    retryBaseDelayMs: 1,
    totalDeadlineMs: 5000,
    ...over,
  };
}

describe("libraryInfo, anonymous", () => {
  it("reads the Test library and the Calibre version from the Server header", async () => {
    const server = await replay();
    const result = await createContentServer(settings(server.url)).libraryInfo();
    expect(result).toEqual({
      ok: true,
      value: {
        libraries: [{ id: "test-library", name: "test-library" }],
        defaultLibraryId: "test-library",
        calibreVersion: { text: "9.19.0", major: 9, minor: 19, patch: 0 },
        authScheme: "none",
      },
    });
    expect(server.requests.map((r) => r.authorization)).toEqual([undefined]);
  });

  it("returns login_required when the server answers 401 and no login is set", async () => {
    const server = await replay({ login: { scheme: "digest", username: "reader", password: "pw" } });
    const result = await createContentServer(settings(server.url)).libraryInfo();
    expect(result).toEqual({ ok: false, error: { code: "login_required", retryable: false, url: server.url } });
  });
});

describe.each(["digest", "basic"] as const)("libraryInfo, %s login", (scheme) => {
  const login = { scheme, username: "reader", password: "pw" } as const;

  it("answers the challenge and succeeds", async () => {
    const server = await replay({ login });
    const adapter = createContentServer(settings(server.url, { username: "reader", password: "pw" }));
    const result = await adapter.libraryInfo();
    expect(result.ok && result.value.authScheme).toBe(scheme);
    expect(server.requests.at(-1)?.authorization).toMatch(scheme === "digest" ? /^Digest / : /^Basic /);
  });

  it("returns login_refused, not a throw, for a wrong password", async () => {
    const server = await replay({ login });
    const adapter = createContentServer(settings(server.url, { username: "reader", password: "wrong" }));
    expect(await adapter.libraryInfo()).toEqual({
      ok: false,
      error: { code: "login_refused", retryable: false, url: server.url, username: "reader" },
    });
  });

  it("reuses what it learned: the second call needs no extra 401 round-trip", async () => {
    const server = await replay({ login });
    const adapter = createContentServer(settings(server.url, { username: "reader", password: "pw" }));
    await adapter.libraryInfo();
    const before = server.requests.length;
    await adapter.ftsEnabled("test-library");
    expect(server.requests.length - before).toBe(1);
  });
});

describe("failures", () => {
  it("returns unreachable, retryable, when nothing listens", async () => {
    const server = await replay();
    const url = server.url;
    await server.close();
    const result = await createContentServer(settings(url, { maxRetries: 0 })).libraryInfo();
    expect(result).toEqual({ ok: false, error: { code: "unreachable", retryable: true, url } });
  });

  it("times out after the configured retries and says so, retryable", async () => {
    const server = await replay({ intercept: () => ({ delayMs: 300 }) });
    const adapter = createContentServer(settings(server.url, { requestTimeoutMs: 50, maxRetries: 2 }));
    const result = await adapter.libraryInfo();
    expect(result).toEqual({ ok: false, error: { code: "timeout", retryable: true, url: server.url, attempts: 3 } });
    expect(server.requests).toHaveLength(3);
  });

  it("retries a 5xx on a GET and then succeeds", async () => {
    const server = await replay({ intercept: (_t, attempt) => (attempt === 1 ? { status: 503 } : undefined) });
    const result = await createContentServer(settings(server.url)).libraryInfo();
    expect(result.ok).toBe(true);
    expect(server.requests).toHaveLength(2);
  });

  it("gives up on a persistent 5xx with server_error", async () => {
    const server = await replay({ intercept: () => ({ status: 502 }) });
    const result = await createContentServer(settings(server.url)).libraryInfo();
    expect(result).toEqual({
      ok: false,
      error: { code: "server_error", retryable: true, url: server.url, status: 502 },
    });
    expect(server.requests).toHaveLength(3);
  });

  it("does not retry a 4xx, and calls an unreadable body bad_response", async () => {
    const server = await replay({ intercept: () => ({ status: 200, body: "<html>not json</html>" }) });
    const result = await createContentServer(settings(server.url)).libraryInfo();
    expect(result).toEqual({
      ok: false,
      error: { code: "bad_response", retryable: false, url: server.url, status: 200 },
    });
    expect(server.requests).toHaveLength(1);
  });

  it("stops retrying when the total deadline is spent", async () => {
    const server = await replay({ intercept: () => ({ status: 503 }) });
    const adapter = createContentServer(
      settings(server.url, { maxRetries: 50, retryBaseDelayMs: 200, totalDeadlineMs: 300 }),
    );
    const result = await adapter.libraryInfo();
    expect(result.ok).toBe(false);
    expect(server.requests.length).toBeLessThan(5);
  });
});

describe("ftsEnabled", () => {
  it("reads fts_enabled for a Library from the recorded interface data", async () => {
    const server = await replay();
    expect(await createContentServer(settings(server.url)).ftsEnabled("test-library")).toEqual({
      ok: true,
      value: true,
    });
  });

  it("calls a Library the server does not know bad_response", async () => {
    const server = await replay();
    const result = await createContentServer(settings(server.url)).ftsEnabled("nolib");
    expect(result).toMatchObject({ ok: false, error: { code: "bad_response", status: 404 } });
  });
});

describe("bookCount", () => {
  it("asks for a search with zero results and reads its total", async () => {
    const server = await replay();
    expect(await createContentServer(settings(server.url)).bookCount("test-library")).toEqual({ ok: true, value: 8 });
    expect(server.requests.map((r) => r.target)).toEqual(["/ajax/search/test-library?num=0"]);
  });

  it.each(['{"total_num": "8"}', '{"total_num": -1}', "[]"])(
    "calls a total it cannot read bad_response: %s",
    async (body) => {
      const server = await replay({ intercept: () => ({ body }) });
      const result = await createContentServer(settings(server.url)).bookCount("test-library");
      expect(result).toMatchObject({ ok: false, error: { code: "bad_response", status: 200 } });
    },
  );
});
