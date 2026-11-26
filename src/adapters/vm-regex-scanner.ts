// The RegexScanner port over node:vm. Stub for the failing test of #23.
import type { RegexScanner } from "../app/ports.js";

export function createVmRegexScanner(_timeoutMs = 1000): RegexScanner {
  return { scan: () => ({ ok: true, value: { matches: [], more: false } }) };
}
