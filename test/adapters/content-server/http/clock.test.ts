// The real clock the transport runs on by default (#198): its sleep waits on real time and its
// jitter draws from [0, 1). The manual clock stands in for it everywhere else.
import { describe, expect, it } from "vitest";
import { realClock } from "../../../../src/adapters/content-server/http/clock.js";

describe("the real clock", () => {
  it("sleeps for at least the time asked", async () => {
    const before = realClock.now();
    await realClock.sleep(50);
    // a lower bound only, with slack for timer rounding: a loaded machine makes a sleep longer, never shorter
    expect(realClock.now() - before).toBeGreaterThanOrEqual(45);
  });

  it("ends a sleep as soon as its signal aborts", async () => {
    const call = new AbortController();
    const slept = realClock.sleep(600_000, call.signal).then(() => "ended");
    call.abort();
    expect(await Promise.race([slept, realClock.sleep(500).then(() => "still asleep")])).toBe("ended");
  });

  it("does not start a sleep whose signal is already aborted", async () => {
    const slept = realClock.sleep(600_000, AbortSignal.abort()).then(() => "ended");
    expect(await Promise.race([slept, realClock.sleep(500).then(() => "still asleep")])).toBe("ended");
  });

  it("draws the jitter from [0, 1)", () => {
    const draws = Array.from({ length: 100 }, () => realClock.random());
    expect(draws.every((d) => typeof d === "number" && d >= 0 && d < 1)).toBe(true);
  });
});
