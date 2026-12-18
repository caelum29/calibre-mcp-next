// The adapter must keep the ContentServer port's promises over the recorded responses.
import { afterAll } from "vitest";
import { createContentServer } from "../../../src/adapters/content-server/content-server.js";
import { describeContentServerContract, type CalibreState } from "../../contracts/content-server.contract.js";
import { startReplayServer } from "../../fakes/replay-server.js";

const replay = await startReplayServer();
// the recordings of the read-only server answer the Write access probe with its refusal (#223)
const readOnly = await startReplayServer({ writeServer: "read-only" });
// the recordings of the book-edit server answer with Book 10's PDF after its metadata changed (#712)
const bookEdit = await startReplayServer({ writeServer: "book-edit" });
afterAll(() => Promise.all([replay.close(), readOnly.close(), bookEdit.close()]));

const urlOf = (state: CalibreState | undefined): string =>
  state === "refused" ? readOnly.url : state === "book-10-edited" ? bookEdit.url : replay.url;

describeContentServerContract("HTTP adapter over the replay server", (state) =>
  Promise.resolve(
    createContentServer({
      serverUrl: urlOf(state),
      requestTimeoutMs: 1000,
      maxRetries: 0,
      retryBaseDelayMs: 1,
      totalDeadlineMs: 5000,
    }),
  ),
);
