// Calibre's `virtual_libraries` command over HTTP (#500): what the adapter makes of an answer of another
// shape, of a refusal and of a read that fails. The contract suites replay the recorded answers.
import { afterEach, describe, expect, it } from "vitest";
import { createContentServer } from "../../../src/adapters/content-server/content-server.js";
import { startReplayServer, type Canned, type ReplayServer } from "../../fakes/replay-server.js";

const started: ReplayServer[] = [];
afterEach(async () => {
  await Promise.all(started.splice(0).map((s) => s.close()));
});

/** The counted Virtual libraries read from a server that gives every request `answer`. */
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
  return { url: replay.url, read: await adapter.virtualLibraryCounts("test-library") };
}

const listed = (value: unknown): Canned => ({ body: JSON.stringify({ result: [true, value] }) });

describe("virtualLibraryCounts over HTTP", () => {
  it("keeps a null count, which Calibre gives for an expression it cannot run", async () => {
    const { read } = await readFrom(listed({ Broken: ['vl:"Gone"', null] }));
    expect(read).toEqual({ ok: true, value: [{ name: "Broken", expression: 'vl:"Gone"', bookCount: null }] });
  });

  it.each([
    ["null", { body: JSON.stringify({ result: null }) }],
    ["no [expression, count] per name", listed({ Craft: "tags:craft" })],
    ["an expression that is no text", listed({ Craft: [1, 2] })],
    ["a count that is no number", listed({ Craft: ["tags:craft", "2"] })],
    ["a list", listed(["Craft"])],
    ["an empty list", listed([])],
    ["an empty text", listed("")],
    ["no value", listed(null)],
    ["a third element beside expression and count", listed({ Craft: ["tags:craft", 2, 3] })],
  ])("is bad_response, not retryable, when Calibre lists %s", async (_, answer) => {
    const { url, read } = await readFrom(answer);
    expect(read).toEqual({ ok: false, error: { code: "bad_response", retryable: false, url, status: 200 } });
  });

  it("is server_error with Calibre's words for a refusal", async () => {
    const { url, read } = await readFrom({ body: JSON.stringify({ result: [false, "No such list"] }) });
    expect(read).toEqual({
      ok: false,
      error: { code: "server_error", retryable: false, url, status: 200, reason: "No such list" },
    });
  });

  it("is calibre_too_old where Calibre has no such command", async () => {
    const { url, read } = await readFrom({ status: 404, body: "No module named virtual_libraries" });
    expect(read).toEqual({ ok: false, error: { code: "calibre_too_old", retryable: false, url, needed: "9.18" } });
  });

  it("fails as the request did", async () => {
    const { url, read } = await readFrom({ status: 500 });
    expect(read).toEqual({ ok: false, error: { code: "server_error", retryable: true, url, status: 500 } });
  });
});
