// The time the Content Server transport reads (#198): the current time, the backoff's sleep, its
// jitter and each request's timeout. Production runs on the real clock; tests pass one that moves
// only when they say so, so no deadline or backoff test races a loaded machine.
import { setTimeout as wait } from "node:timers/promises";

/** What the transport reads about time: the clock, the backoff's sleep and jitter, a request's timeout. */
export interface Clock {
  /** The current time in milliseconds. */
  now(): number;
  /** Resolves after `ms` milliseconds, or as soon as `signal` aborts. */
  sleep(ms: number, signal?: AbortSignal): Promise<void>;
  /** A number in [0, 1), for the backoff's jitter. */
  random(): number;
  /** A signal that aborts with a `TimeoutError` after `ms`: a request's timeout. */
  timeout(ms: number): AbortSignal;
}

/** The real clock: Node's time, timers and `Math.random`. */
export const realClock: Clock = {
  now: () => Date.now(),
  sleep: async (ms, signal) => {
    try {
      await wait(ms, undefined, { signal });
    } catch {
      // an aborted sleep ends early; its caller reads the signal
    }
  },
  random: () => Math.random(),
  timeout: (ms) => AbortSignal.timeout(ms),
};
