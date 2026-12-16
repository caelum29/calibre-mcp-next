// The set-fields adapter reads a Book's Comments back from its answer (#515), over the probe's
// recordings (#514): a value that starts with `<` comes back unchanged, and a clear leaves no Comments.
import { afterEach, describe, expect, it } from "vitest";
import { createContentServerPorts } from "../../../src/adapters/content-server/content-server-writes.js";
import { startReplayServer, type ReplayServer } from "../../fakes/replay-server.js";

const started: ReplayServer[] = [];
afterEach(async () => {
  await Promise.all(started.splice(0).map((s) => s.close()));
});

async function writes() {
  const replay = await startReplayServer();
  started.push(replay);
  const settings = {
    serverUrl: replay.url,
    requestTimeoutMs: 1000,
    maxRetries: 0,
    retryBaseDelayMs: 1,
    totalDeadlineMs: 5000,
  };
  return createContentServerPorts(settings).writes;
}

describe("set-fields of Comments over HTTP", () => {
  it("answers with the Comments as sent when they start with <", async () => {
    const port = await writes();
    const result = await port.setFields({
      libraryId: "test-library",
      bookId: 23,
      changes: { comments: "<p>A <b>bold</b> claim.</p>" },
    });
    expect(result).toMatchObject({ ok: true, value: { comments: "<p>A <b>bold</b> claim.</p>" } });
  });

  it("answers a clear with no Comments", async () => {
    const port = await writes();
    const result = await port.setFields({ libraryId: "test-library", bookId: 29, changes: { comments: "" } });
    expect(result.ok && result.value["comments"]).toBeUndefined();
  });
});
