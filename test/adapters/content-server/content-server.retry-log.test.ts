// Content Server retries and give-ups in the Server log (#70, ADR-0020 change 2): the adapter on the
// replay server reports each retry and each give-up to an in-memory ServerLog, with the request path
// (never its query string) and the Library ID; its results stay as they were.
import { afterEach, describe, expect, it } from "vitest";
import { createContentServer } from "../../../src/adapters/content-server/content-server.js";
import type { ContentServerSettings } from "../../../src/app/ports/content-server.js";
import { FakeServerLog } from "../../fakes/fake-server-log.js";
import { ManualTimeouts } from "../../fakes/manual-timeouts.js";
import { startReplayServer, type ReplayOptions, type ReplayServer } from "../../fakes/replay-server.js";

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
  return { serverUrl, requestTimeoutMs: 1000, maxRetries: 2, retryBaseDelayMs: 1, totalDeadlineMs: 5000, ...over };
}

const COUNT_PATH = "/ajax/search/test-library";

describe("Content Server retries in the Server log", () => {
  it("reports a 503 that a retry recovers from as one retry and no give-up, and still succeeds", async () => {
    const server = await replay({ intercept: (_t, attempt) => (attempt === 1 ? { status: 503 } : undefined) });
    const log = new FakeServerLog();
    const result = await createContentServer(settings(server.url), log).bookCount("test-library");
    expect(result.ok).toBe(true);
    expect(log.retries).toEqual([
      { attempt: 1, httpStatus: 503, retryable: true, path: COUNT_PATH, libraryId: "test-library" },
    ]);
    expect(log.gaveUps).toEqual([]);
  });

  it("reports two retries and one give-up for a 503 on every attempt, and returns server_error as before", async () => {
    const server = await replay({ intercept: () => ({ status: 503 }) });
    const log = new FakeServerLog();
    const result = await createContentServer(settings(server.url, { maxRetries: 2 }), log).bookCount("test-library");
    expect(result).toEqual({
      ok: false,
      error: { code: "server_error", retryable: true, url: server.url, status: 503 },
    });
    const event = { httpStatus: 503, retryable: true, path: COUNT_PATH, libraryId: "test-library" };
    expect(log.retries).toEqual([
      { attempt: 1, ...event },
      { attempt: 2, ...event },
    ]);
    expect(log.gaveUps).toEqual([{ attempt: 3, ...event }]);
  });

  it("reports a timeout retry without an httpStatus, and a call with no Library without a Library ID", async () => {
    const timeouts = new ManualTimeouts();
    const server = await replay({ intercept: (_t, attempt) => (attempt === 1 ? timeouts.holdAndExpire() : undefined) });
    const log = new FakeServerLog();
    const result = await createContentServer(settings(server.url), log, timeouts.signal).libraryInfo();
    expect(result.ok).toBe(true);
    // toStrictEqual: an `httpStatus: undefined` key would still reach the log record
    expect(log.retries).toStrictEqual([{ attempt: 1, retryable: true, path: "/ajax/library-info" }]);
  });

  it("never puts a search expression in the path", async () => {
    const timeouts = new ManualTimeouts();
    const server = await replay({ intercept: (_t, attempt) => (attempt === 1 ? timeouts.holdAndExpire() : undefined) });
    const log = new FakeServerLog();
    await createContentServer(settings(server.url), log, timeouts.signal).search("test-library", "tags:detective", {
      offset: 0,
      limit: 20,
    });
    expect(log.retries.map((r) => r.path)).toEqual([COUNT_PATH]);
  });

  it("gives up on a search that times out every attempt, with no httpStatus and no expression in the path", async () => {
    const timeouts = new ManualTimeouts();
    const server = await replay({ intercept: () => timeouts.holdAndExpire() });
    const log = new FakeServerLog();
    const result = await createContentServer(settings(server.url, { maxRetries: 1 }), log, timeouts.signal).search(
      "test-library",
      "tags:detective",
      { offset: 0, limit: 20 },
    );
    expect(result).toEqual({ ok: false, error: { code: "timeout", retryable: true, url: server.url, attempts: 2 } });
    expect(log.gaveUps).toEqual([{ attempt: 2, retryable: true, path: COUNT_PATH, libraryId: "test-library" }]);
  });
});
