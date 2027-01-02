// The adapter must keep the ContentServer port's promises over the recorded responses.
import { afterAll } from "vitest";
import { createContentServer } from "../../../src/adapters/content-server/content-server.js";
import { describeContentServerContract, type CalibreState } from "../../contracts/content-server.contract.js";
import { startReplayServer, type ReplayServer } from "../../fakes/replay-server.js";

const replay = await startReplayServer();
// the recordings of the read-only server answer the Write access probe with its refusal (#223)
const readOnly = await startReplayServer({ writeServer: "read-only" });
// the recordings of the book-edit server answer with Book 10's PDF after its metadata changed (#712)
const bookEdit = await startReplayServer({ writeServer: "book-edit" });
// the recordings of Calibre 9.22 answer a refused expression with a 400 and its reason (#1020)
const calibre922 = await startReplayServer({ writeServer: "calibre-9-22" });
afterAll(() => Promise.all([replay, readOnly, bookEdit, calibre922].map((server) => server.close())));

const SERVERS: Readonly<Record<CalibreState, ReplayServer>> = {
  allowed: replay,
  refused: readOnly,
  "book-10-edited": bookEdit,
  "calibre-9-22": calibre922,
};
const urlOf = (state: CalibreState = "allowed"): string => SERVERS[state].url;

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
