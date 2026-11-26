// Request timeouts the test fires by hand, in place of AbortSignal.timeout (#103): an attempt times
// out because the test says so, never because a loaded machine was slow. Pair it with the replay
// server's `hold`, so the held attempt can end only through this timeout.
import type { Canned } from "./replay-server.js";

/** What AbortSignal.timeout aborts with when its time is up. */
const timeoutReason = (): DOMException => new DOMException("The operation was aborted due to timeout", "TimeoutError");

/** A TimeoutSignal source for createContentServer whose timeouts fire only on `expire()`. */
export class ManualTimeouts {
  /** The timeout of every request the adapter started, in order. */
  readonly requested: number[] = [];
  private readonly armed: AbortController[] = [];

  /** The adapter's timeout source: a signal that aborts only when the test expires it. */
  readonly signal = (ms: number): AbortSignal => {
    this.requested.push(ms);
    const controller = new AbortController();
    this.armed.push(controller);
    return controller.signal;
  };

  /** Time out every request in flight. */
  expire(): void {
    for (const controller of this.armed.splice(0)) controller.abort(timeoutReason());
  }

  /**
   * For an `intercept`: hold this request and time it out at once. Safe because the adapter asks
   * for the signal before it sends, so the arriving request's signal is already armed.
   */
  holdAndExpire(): Canned {
    this.expire();
    return { hold: true };
  }
}
