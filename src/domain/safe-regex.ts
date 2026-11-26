// The one way a user-supplied regex is compiled. Stub for the failing test of #23.
import { err, type Result } from "./result.js";

/** A pattern that passed the guard, ready for the RegexScanner port. */
export type SafeRegex = { source: string; flags: string };

/** Why a pattern was refused. */
export interface InvalidPattern {
  code: "invalid_pattern";
  pattern: string;
  reason: string;
}

export function compileSafeRegex(pattern: string): Result<SafeRegex, InvalidPattern> {
  return err({ code: "invalid_pattern", pattern, reason: "" });
}
