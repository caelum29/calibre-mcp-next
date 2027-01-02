// A Clock the test drives, in place of the real one (#103, #198): time moves only through `sleep`,
// which resolves at once, the jitter draws the value the test sets, and a request times out only
// when the test expires it. Pair `holdAndExpire` with the replay server's `hold`, so the held
// attempt can end only through this timeout. A Format download's limits are moments (#959): `advance`
// moves the time and fires what came due on the way.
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
  /** Set by a test: called when a backoff starts, which then ends only through its signal (#959). */
  duringSleep: (() => void) | undefined;
  private armed: { controller: AbortController; dueAt: number }[] = [];
  /** Whether the time was read since the last {@link advance}. */
  private wasRead = false;
  private onRead: (() => void) | undefined;

  now(): number {
    this.wasRead = true;
    this.onRead?.();
    return this.time;
  }

  /** Moves the time forward by `ms` and resolves at once, unless {@link duringSleep} is set. */
  sleep(ms: number, signal?: AbortSignal): Promise<void> {
    this.slept.push(ms);
    if (this.duringSleep) return this.sleepUntilAborted(this.duringSleep, signal);
    this.time += ms;
    return Promise.resolve();
  }

  /** Moves the time forward by `ms`, firing each timeout at the moment it comes due. */
  advance(ms: number): void {
    const until = this.time + ms;
    for (let next = this.takeDue(until); next; next = this.takeDue(until)) {
      this.time = Math.max(this.time, next.dueAt);
      next.controller.abort(timeoutReason());
    }
    this.time = until;
    this.wasRead = false;
  }

  /**
   * Resolves once the time was read since the last {@link advance}. The transport reads it for every chunk of a
   * download, so a test that waits for this between two chunks knows that bytes arrived after the last advance.
   */
  untilRead(): Promise<void> {
    if (this.wasRead) return Promise.resolve();
    return new Promise((resolve) => {
      this.onRead = resolve;
    });
  }

  random(): number {
    return this.randomValue;
  }

  /** A signal that aborts only when the test expires it. */
  timeout(ms: number): AbortSignal {
    this.requested.push(ms);
    const controller = new AbortController();
    this.armed.push({ controller, dueAt: this.time + ms });
    return controller.signal;
  }

  /** Time out every request in flight. */
  expire(): void {
    for (const { controller } of this.armed.splice(0)) controller.abort(timeoutReason());
  }

  /**
   * For an `intercept`: hold this request and time it out at once. Safe because the transport asks
   * for the signal before it sends, so the arriving request's signal is already armed.
   */
  holdAndExpire(): Canned {
    this.expire();
    return { hold: true };
  }

  /** The earliest timeout due by `until`, no longer armed; undefined when there is none. */
  private takeDue(until: number): { controller: AbortController; dueAt: number } | undefined {
    const next = this.armed.filter(({ dueAt }) => dueAt <= until).toSorted((a, b) => a.dueAt - b.dueAt)[0];
    this.armed = this.armed.filter((timeout) => timeout !== next);
    return next;
  }

  private sleepUntilAborted(started: () => void, signal: AbortSignal | undefined): Promise<void> {
    if (!signal) throw new Error("this backoff would never end: it was given no signal");
    const aborted = new Promise<void>((resolve) => {
      signal.addEventListener("abort", () => resolve(), { once: true });
    });
    started();
    return aborted;
  }
}
