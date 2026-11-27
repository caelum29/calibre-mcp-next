// The adapter must keep the ContentServer port's promises over the recorded responses.
import { afterAll } from "vitest";
import { createContentServer } from "../../../src/adapters/content-server/content-server.js";
import { describeContentServerContract } from "../../contracts/content-server.contract.js";
import { startReplayServer } from "../../fakes/replay-server.js";

const replay = await startReplayServer();
afterAll(() => replay.close());

describeContentServerContract("HTTP adapter over the replay server", () =>
  Promise.resolve(
    createContentServer({
      serverUrl: replay.url,
      requestTimeoutMs: 1000,
      maxRetries: 0,
      retryBaseDelayMs: 1,
      totalDeadlineMs: 5000,
    }),
  ),
);
