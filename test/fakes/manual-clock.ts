// A Clock the test drives, in place of the real one (#103, #198): time moves only through `sleep`,
// which resolves at once, the jitter draws the value the test sets, and a request times out only
// when the test expires it. Pair `holdAndExpire` with the replay server's `hold`, so the held
// attempt can end only through this timeout.
import type { Clock } from "../../src/adapters/content-server/http/clock.js";
import type { Canned } from "./replay-server.js";

/** What AbortSignal.timeout aborts with when its time is up. */
const timeoutReason = (): DOMException => new DOMException("The operation was aborted due to timeout", "TimeoutError");

// Not 0: a time read as if it were elapsed time would show.
const START_MS = 1_000_000;

/** A Clock for createTransport and createContentServer that never waits on real time. */
export class ManualClock implements Clock {
  /** The timeout of every request the transport started, in order. */
  readonly requested: number[] = [];
  /** Every backoff the transport slept, in order. */
  readonly slept: number[] = [];
  /** What `random()` returns; 0.5 makes the jitter factor exactly 1. */
  randomValue = 0.5;
  private time = START_MS;
  private readonly armed: AbortController[] = [];

  now(): number {
    return this.time;
  }

  /** Moves the time forward by `ms` and resolves at once. */
  sleep(ms: number): Promise<void> {
    this.slept.push(ms);
    this.time += ms;
    return Promise.resolve();
  }

  random(): number {
    return this.randomValue;
  }

  /** A signal that aborts only when the test expires it. */
  timeout(ms: number): AbortSignal {
    this.requested.push(ms);
    const controller = new AbortController();
    this.armed.push(controller);
    return controller.signal;
  }

  /** Time out every request in flight. */
  expire(): void {
    for (const controller of this.armed.splice(0)) controller.abort(timeoutReason());
  }

  /**
   * For an `intercept`: hold this request and time it out at once. Safe because the transport asks
   * for the signal before it sends, so the arriving request's signal is already armed.
   */
  holdAndExpire(): Canned {
    this.expire();
    return { hold: true };
  }
}
