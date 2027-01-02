// Runs one tier of the Figures golden set through an extraction and reports it: the open tier passes or fails,
// the local tier only shows its table (ADR-0058). A tier that did not run says why and never counts as passed.

import type { Extraction } from "./extraction.js";
import type { GoldenSet } from "./golden-set.js";

/** A tier: its set and the folder its file paths start from. */
export interface Tier {
  set: GoldenSet;
  root: string;
}

/** Whether the tier passed, and its report. */
export interface TierReport {
  pass: boolean;
  lines: string[];
}

/** The open tier: passes only when it ran and every verdict is the frozen one. */
export function reportOpenTier(tier: Tier, extraction: Extraction): Promise<TierReport> {
  throw new Error(`not implemented: ${tier.root}, ${String(extraction)}`);
}

/** The local tier: each figure before (the frozen verdict) and after, named by Book id and Figure label only. */
export function reportLocalTier(tier: Tier, extraction: Extraction): Promise<string[]> {
  throw new Error(`not implemented: ${tier.root}, ${String(extraction)}`);
}
