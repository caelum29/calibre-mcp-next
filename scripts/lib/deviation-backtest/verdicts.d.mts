// Types for verdicts.mjs, so the TypeScript tests can import it without allowJs.
import type { Section } from "./body.mjs";
import type { Verdict } from "./score.mjs";

/** The classifier's verdicts on `items`, or the problem that keeps its `output` from counting. */
export function parseVerdicts(
  output: string,
  items: readonly { id: string; section: Section }[],
): { verdicts: Verdict[] } | { problem: string };
