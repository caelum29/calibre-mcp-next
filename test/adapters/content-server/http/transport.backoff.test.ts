// The read's backoff on the manual clock (#198): the delay doubles per retry, the jitter scales it by
// 0.5 + random, and the read gives up once the time spent plus the next delay reaches the total
// deadline. Every 5xx is a canned answer; no test waits on the real clock.
import { afterEach, describe, expect, it } from "vitest";
import type { ContentServerSettings } from "../../../../src/app/ports/content-server.js";
import { createTransport } from "../../../../src/adapters/content-server/http/transport.js";
import { ManualClock } from "../../../fakes/manual-clock.js";
import { startReplayServer, type ReplayServer } from "../../../fakes/replay-server.js";

const started: ReplayServer[] = [];
afterEach(async () => {
  await Promise.all(started.splice(0).map((s) => s.close()));
});

const NO_LOG = { contentServerRetry: () => undefined, contentServerGaveUp: () => undefined };

/** A replay server that answers every request with a 503, so every attempt is retried. */
async function alwaysUnavailable(): Promise<ReplayServer> {
  const server = await startReplayServer({ intercept: () => ({ status: 503 }) });
  started.push(server);
  return server;
}

/** Reads library-info once through a transport on `clock`, retrying 503s per `over`. */
async function readOn(clock: ManualClock, over: Partial<ContentServerSettings>): Promise<ReplayServer> {
  const server = await alwaysUnavailable();
  const settings = { serverUrl: server.url, requestTimeoutMs: 1000, maxRetries: 3, totalDeadlineMs: 100_000 };
  const transport = createTransport({ retryBaseDelayMs: 100, ...settings, ...over }, NO_LOG, clock);
  await transport.read({ method: "GET", target: "/ajax/library-info" });
  return server;
}

describe("the backoff between a read's retries", () => {
  it("doubles the delay for each retry", async () => {
    const clock = new ManualClock();
    const server = await readOn(clock, { maxRetries: 3, retryBaseDelayMs: 100 });
    expect(clock.slept).toEqual([100, 200, 400]);
    expect(server.requests).toHaveLength(4);
  });

  it("sleeps half the base delay when the jitter draws 0", async () => {
    const clock = new ManualClock();
    clock.randomValue = 0;
    await readOn(clock, { maxRetries: 1, retryBaseDelayMs: 1024 });
    expect(clock.slept).toEqual([512]);
  });

  it("sleeps just under 1.5 times the base delay when the jitter draws just under 1", async () => {
    const clock = new ManualClock();
    // 1 - 2^-10 and a base of 1024 keep the product exact: 1024 × 1.4990234375 = 1535
    clock.randomValue = 1 - 2 ** -10;
    await readOn(clock, { maxRetries: 1, retryBaseDelayMs: 1024 });
    expect(clock.slept).toEqual([1535]);
  });
});

describe("the total deadline of a read", () => {
  it("gives up when the time spent plus the next delay equals the deadline", async () => {
    const clock = new ManualClock();
    const server = await readOn(clock, { maxRetries: 5, retryBaseDelayMs: 1000, totalDeadlineMs: 1000 });
    expect(server.requests).toHaveLength(1);
    expect(clock.slept).toEqual([]);
  });

  it("retries when the time spent plus the next delay is one millisecond short of the deadline", async () => {
    const clock = new ManualClock();
    const server = await readOn(clock, { maxRetries: 5, retryBaseDelayMs: 1000, totalDeadlineMs: 1001 });
    // after the 1000 ms backoff, the next one (2000 ms) ends past the deadline
    expect(server.requests).toHaveLength(2);
    expect(clock.slept).toEqual([1000]);
  });
});
