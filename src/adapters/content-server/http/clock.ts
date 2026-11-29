// The time the Content Server transport reads (#198): the current time, the backoff's sleep, its
// jitter and each request's timeout. Production runs on the real clock; tests pass one that moves
// only when they say so, so no deadline or backoff test races a loaded machine.
import { setTimeout as wait } from "node:timers/promises";

/** Everything about time the transport reads. */
export interface Clock {
  /** The current time in milliseconds. */
  now(): number;
  /** Resolves after `ms` milliseconds. */
  sleep(ms: number): Promise<void>;
  /** A number in [0, 1), for the backoff's jitter. */
  random(): number;
  /** A signal that aborts with a `TimeoutError` after `ms`: a request's timeout. */
  timeout(ms: number): AbortSignal;
}

/** The real clock: Node's time, timers and `Math.random`. */
export const realClock: Clock = {
  now: () => Date.now(),
  sleep: async (ms) => {
    await wait(ms);
  },
  random: () => Math.random(),
  timeout: (ms) => AbortSignal.timeout(ms),
};
