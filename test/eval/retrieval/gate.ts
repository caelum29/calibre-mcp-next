// The eval gate: a ranking against the Old server's Baseline, tier by tier. A tier that did not run never
// counts as passed.

import type { Connect } from "./ranking.js";

/** Whether every tier passed, and the report, one line each. */
export interface GateResult {
  pass: boolean;
  lines: string[];
}

/** Compares the ranking of every tier with the Baseline of `dir`. */
export function runGate(_connect: Connect, _dir: string = import.meta.dirname): Promise<GateResult> {
  return Promise.reject(new Error("not implemented"));
}

/** `pnpm eval --gate`: prints the report and returns the exit code. */
export function gateMain(_argv: readonly string[], _connect: Connect): Promise<number> {
  return Promise.reject(new Error("not implemented"));
}
