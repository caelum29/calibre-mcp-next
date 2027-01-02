// `pnpm figures:golden`: prints the section a pull request that changes Figures code carries (ADR-0058), the open
// tier's result and, where FIGURES_LOCAL_TIER names the local set, its before and after table.

import type { Extraction } from "./extraction.js";
import type { Tier } from "./tier.js";

/** The variable that holds the path of the local tier's set. */
export const LOCAL_TIER_ENV = "FIGURES_LOCAL_TIER";

/** What the command runs on. */
export interface GoldenInput {
  open: Tier;
  /** The extraction of this checkout's Figures code. */
  connected: Extraction;
  env: NodeJS.ProcessEnv;
}

/** The exit code, 0 only when the open tier passed, and the section to paste. The local tier never fails it. */
export function goldenMain(argv: readonly string[], input: GoldenInput): Promise<{ code: number; text: string }> {
  throw new Error(`not implemented: ${argv.length}, ${input.open.root}, ${LOCAL_TIER_ENV}`);
}
