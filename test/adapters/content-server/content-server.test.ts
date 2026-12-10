// Adapter contract: the Content Server adapter against the replay server (ADR-0015), across
// capabilities: its login and how its transport fails. Each capability's cases are in its own file.
import { describe, expect, it } from "vitest";
import { createContentServer } from "../../../src/adapters/content-server/content-server.js";
import { ManualClock } from "../../fakes/manual-clock.js";
import { replay, settings } from "./replay-adapter.js";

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
    const clock = new ManualClock();
    const server = await replay({ intercept: () => clock.holdAndExpire() });
    const adapter = createContentServer(settings(server.url, { maxRetries: 2 }), undefined, clock);
    const result = await adapter.libraryInfo();
    expect(result).toEqual({ ok: false, error: { code: "timeout", retryable: true, url: server.url, attempts: 3 } });
    expect(server.requests).toHaveLength(3);
  });

  it("gives every attempt the configured request timeout", async () => {
    const clock = new ManualClock();
    const server = await replay({ intercept: () => clock.holdAndExpire() });
    const adapter = createContentServer(settings(server.url, { requestTimeoutMs: 700 }), undefined, clock);
    await adapter.libraryInfo();
    expect(clock.requested).toEqual([700, 700, 700]);
  });

  it("cuts a retry's timeout to what is left of the total deadline", async () => {
    const clock = new ManualClock();
    const server = await replay({ intercept: () => clock.holdAndExpire() });
    // the first attempt and its timeout take no time on the manual clock; the 100 ms backoff does
    const over = { requestTimeoutMs: 10_000, totalDeadlineMs: 5000, maxRetries: 1, retryBaseDelayMs: 100 };
    await createContentServer(settings(server.url, over), undefined, clock).libraryInfo();
    expect(clock.requested).toEqual([5000, 4900]);
  });

  it("times out on the real clock by default when the Content Server never answers", async () => {
    const server = await replay({ intercept: () => ({ hold: true }) });
    const adapter = createContentServer(settings(server.url, { requestTimeoutMs: 20, maxRetries: 0 }));
    expect(await adapter.libraryInfo()).toEqual({
      ok: false,
      error: { code: "timeout", retryable: true, url: server.url, attempts: 1 },
    });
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
    const clock = new ManualClock();
    const adapter = createContentServer(
      settings(server.url, { maxRetries: 50, retryBaseDelayMs: 200, totalDeadlineMs: 300 }),
      undefined,
      clock,
    );
    const result = await adapter.libraryInfo();
    expect(result.ok).toBe(false);
    // 200 ms slept after the first 503; the next backoff, 400 ms, would end past the 300 ms deadline
    expect(server.requests).toHaveLength(2);
    expect(clock.slept).toEqual([200]);
  });
});
