// What a human or an agent reads when an Index cannot be used: what is wrong, and the one next step (ADR-0067).
import type { IndexError } from "./index-error.js";

/** The text of `error`; `build` is the whole command of `index build`. */
export function describeIndexError(error: IndexError, build: string): string {
  throw new Error(`not implemented: ${error.code} ${build}`);
}
