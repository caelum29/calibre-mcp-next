// How often the cutting pauses for the event loop (#988): only after 20 ms of work, as each pause costs time.
import { afterEach, describe, expect, it, vi } from "vitest";
import { chunkForEmbeddingAsync } from "../../../src/domain/index-text/chunk-cuts.js";

afterEach(() => vi.restoreAllMocks());

describe("chunkForEmbeddingAsync", () => {
  it.each([
    { msPerChunk: 20, pauses: 9 },
    { msPerChunk: 10, pauses: 4 },
    { msPerChunk: 1, pauses: 0 },
  ])("pauses $pauses times over 9 windows of $msPerChunk ms", async ({ msPerChunk, pauses }) => {
    let now = 1000;
    // the clock moves with each look at it
    vi.spyOn(Date, "now").mockImplementation(() => (now += msPerChunk));
    const paused = vi.spyOn(globalThis, "setImmediate");
    expect(await chunkForEmbeddingAsync("x".repeat(90), { budget: 10 })).toHaveLength(9);
    expect(paused).toHaveBeenCalledTimes(pauses);
  });
});
