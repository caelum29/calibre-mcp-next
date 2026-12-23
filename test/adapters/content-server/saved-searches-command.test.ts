// Calibre's `saved_searches` command over HTTP (#499): what the adapter makes of an answer that is no
// name → expression object, and of a read that fails. The contract suite replays the recorded answers.
import { afterEach, describe, expect, it } from "vitest";
import { createContentServer } from "../../../src/adapters/content-server/content-server.js";
import { startReplayServer, type Canned, type ReplayServer } from "../../fakes/replay-server.js";

const started: ReplayServer[] = [];
afterEach(async () => {
  await Promise.all(started.splice(0).map((s) => s.close()));
});

/** The Saved searches read from a server that gives every request `answer`. */
async function readFrom(answer: Canned) {
  const replay = await startReplayServer({ intercept: () => answer });
  started.push(replay);
  const adapter = createContentServer({
    serverUrl: replay.url,
    requestTimeoutMs: 1000,
    maxRetries: 0,
    retryBaseDelayMs: 1,
    totalDeadlineMs: 5000,
  });
  return { url: replay.url, read: await adapter.savedSearches("test-library") };
}

describe("savedSearches over HTTP", () => {
  it.each([
    ["null", null],
    ["a text", "Rust"],
    ["a list", ["Rust"]],
    ["an expression that is no text", { Rust: 1 }],
  ])("is bad_response, not retryable, when Calibre lists %s", async (_, result) => {
    const { url, read } = await readFrom({ body: JSON.stringify({ result }) });
    expect(read).toEqual({ ok: false, error: { code: "bad_response", retryable: false, url, status: 200 } });
  });

  it("fails as the request did", async () => {
    const { url, read } = await readFrom({ status: 500 });
    expect(read).toEqual({ ok: false, error: { code: "server_error", retryable: true, url, status: 500 } });
  });
});
