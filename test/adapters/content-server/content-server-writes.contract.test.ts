// The write adapter must keep the ContentServerWrites port's promises over the recorded writes (#31).
// It enters the failure states through the replay server: the read-only server's 403 recording
// served for the next write of a method, or the connection dropped after the request (#33).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll } from "vitest";
import { createContentServerPorts } from "../../../src/adapters/content-server/content-server-writes.js";
import {
  describeContentServerWritesContract,
  WRITE_METHODS,
  type WriteMethod,
  type WritesTarget,
} from "../../contracts/content-server-writes.contract.js";
import { startReplayServer, type Canned, type ReplayServer } from "../../fakes/replay-server.js";

const REFUSAL: unknown = JSON.parse(
  readFileSync(
    join(import.meta.dirname, "../../fixtures/content-server/post-cdb-set-fields-4-test-library-592b3547.json"),
    "utf8",
  ),
);

/** The 403 recording as a canned answer, whatever write it is served for. */
function cannedOf(recording: unknown): Canned {
  if (typeof recording !== "object" || recording === null) throw new Error("the 403 recording is no object");
  const { status, body } = recording as { status?: unknown; body?: unknown };
  if (typeof status !== "number" || typeof body !== "string") throw new Error("the 403 recording has no text body");
  return { status, body, headers: { "content-type": "text/plain" } };
}

const refusal = cannedOf(REFUSAL);

const ROUTE: Record<WriteMethod, string> = {
  setFields: "/cdb/set-fields/",
  addBook: "/cdb/add-book/",
  deleteBooks: "/cdb/delete-books/",
  changeCategoryItem: "/cdb/cmd/items/",
  // addFormat shares set-fields' route: a planned failure goes to the method it was planned for
  addFormat: "/cdb/set-fields/",
  addDataFile: "/data-files/upload/",
  // both share the command's route: a planned failure goes to the method it was planned for
  addSavedSearch: "/cdb/cmd/saved_searches/",
  removeSavedSearch: "/cdb/cmd/saved_searches/",
  addVirtualLibrary: "/cdb/cmd/virtual_libraries/",
  renameVirtualLibrary: "/cdb/cmd/virtual_libraries/",
  removeVirtualLibrary: "/cdb/cmd/virtual_libraries/",
};

const started: ReplayServer[] = [];
afterAll(async () => {
  await Promise.all(started.map((s) => s.close()));
});

async function replayTarget(writeServer?: "author-sort"): Promise<WritesTarget> {
  const planned = new Map<WriteMethod, Canned>();
  const replay = await startReplayServer({
    ...(writeServer && { writeServer }),
    intercept: (target) => {
      const method = WRITE_METHODS.find((m) => target.startsWith(ROUTE[m]) && planned.has(m));
      const canned = method && planned.get(method);
      if (method) planned.delete(method);
      return canned;
    },
  });
  started.push(replay);
  const { server, writes } = createContentServerPorts({
    serverUrl: replay.url,
    requestTimeoutMs: 1000,
    maxRetries: 0,
    retryBaseDelayMs: 1,
    totalDeadlineMs: 5000,
  });
  return {
    writes,
    reads: server,
    refuseNext: (method) => planned.set(method, refusal),
    dropNext: (method) => planned.set(method, { drop: true }),
    sent: (method) => replay.requests.filter((r) => r.target.startsWith(ROUTE[method])).length,
  };
}

describeContentServerWritesContract("HTTP adapter over the replay server", replayTarget);
