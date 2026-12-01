// The adapter must keep the ContentServer port's promises over the recorded responses.
import { afterAll } from "vitest";
import { createContentServer } from "../../../src/adapters/content-server/content-server.js";
import { describeContentServerContract } from "../../contracts/content-server.contract.js";
import { startReplayServer } from "../../fakes/replay-server.js";

const replay = await startReplayServer();
// the recordings of the read-only server answer the Write access probe with its refusal (#223)
const readOnly = await startReplayServer({ writeServer: "read-only" });
afterAll(() => Promise.all([replay.close(), readOnly.close()]));

describeContentServerContract("HTTP adapter over the replay server", (writes) =>
  Promise.resolve(
    createContentServer({
      serverUrl: writes === "refused" ? readOnly.url : replay.url,
      requestTimeoutMs: 1000,
      maxRetries: 0,
      retryBaseDelayMs: 1,
      totalDeadlineMs: 5000,
    }),
  ),
);
