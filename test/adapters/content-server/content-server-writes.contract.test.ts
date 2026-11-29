// The write adapter must keep the ContentServerWrites port's promises over the recorded write (#31).
import { afterAll } from "vitest";
import { createContentServerPorts } from "../../../src/adapters/content-server/content-server-writes.js";
import { describeContentServerWritesContract } from "../../contracts/content-server-writes.contract.js";
import { startReplayServer } from "../../fakes/replay-server.js";

const replay = await startReplayServer();
afterAll(() => replay.close());

describeContentServerWritesContract("HTTP adapter over the replay server", () =>
  Promise.resolve(
    createContentServerPorts({
      serverUrl: replay.url,
      requestTimeoutMs: 1000,
      maxRetries: 0,
      retryBaseDelayMs: 1,
      totalDeadlineMs: 5000,
    }).writes,
  ),
);
