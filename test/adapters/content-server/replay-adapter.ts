// The Content Server adapter over the replay server for its tests (ADR-0015): a replay that closes
// after each test, and the settings the adapter is built with.
import { afterEach } from "vitest";
import type { ContentServerSettings } from "../../../src/app/ports/content-server.js";
import { startReplayServer, type ReplayOptions, type ReplayServer } from "../../fakes/replay-server.js";

const started: ReplayServer[] = [];
afterEach(async () => {
  await Promise.all(started.splice(0).map((s) => s.close()));
});

/** A replay server that closes after the test. */
export async function replay(options?: ReplayOptions): Promise<ReplayServer> {
  const server = await startReplayServer(options);
  started.push(server);
  return server;
}

/** Settings for an adapter on `serverUrl`, quick to retry, with `over` on top. */
export function settings(serverUrl: string, over: Partial<ContentServerSettings> = {}): ContentServerSettings {
  return {
    serverUrl,
    requestTimeoutMs: 1000,
    maxRetries: 2,
    retryBaseDelayMs: 1,
    totalDeadlineMs: 5000,
    ...over,
  };
}
