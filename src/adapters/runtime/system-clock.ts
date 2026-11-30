// The Clock port over the system clock: what a Confirmation's expiry is measured against (#34).
import type { Clock } from "../../app/ports/runtime.js";

/** The {@link Clock} of this machine. */
export function createSystemClock(): Clock {
  return { now: () => Date.now() };
}
