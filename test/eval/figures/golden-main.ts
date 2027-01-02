// `pnpm figures:golden`: prints the section a pull request that changes Figures code carries (ADR-0058), the open
// tier's result and, where FIGURES_LOCAL_TIER names the local set, its before and after table.

import { dirname } from "node:path";
import { parseArgs } from "node:util";

import { fromAnswers, type Extraction } from "./extraction.js";
import { loadGoldenSet } from "./golden-set.js";
import { reportLocalTier, reportOpenTier, type Tier } from "./tier.js";

/** The variable that holds the path of the local tier's set. */
export const LOCAL_TIER_ENV = "FIGURES_LOCAL_TIER";

/** What the command runs on. */
export interface GoldenInput {
  open: Tier;
  /** The extraction of this checkout's Figures code. */
  connected: Extraction;
  env: NodeJS.ProcessEnv;
}

/** The local tier's report, or none while its variable is unset. */
async function localLines(path: string | undefined, extraction: Extraction): Promise<string[]> {
  if (path === undefined || path === "") return [];
  let tier: Tier;
  try {
    tier = { set: loadGoldenSet(path), root: dirname(path) };
  } catch (error) {
    const why = error instanceof Error ? error.message : String(error);
    return ["", `Local tier: skipped: ${LOCAL_TIER_ENV} names ${path}, which is no set: ${why}`];
  }
  return ["", ...(await reportLocalTier(tier, extraction))];
}

/** The exit code, 0 only when the open tier passed, and the section to paste. The local tier never fails it. */
export async function goldenMain(
  argv: readonly string[],
  { open, connected, env }: GoldenInput,
): Promise<{ code: number; text: string }> {
  const { values } = parseArgs({ args: [...argv], options: { answers: { type: "string", multiple: true } } });
  const extraction = values.answers === undefined ? connected : fromAnswers(values.answers);
  const { pass, lines } = await reportOpenTier(open, extraction);
  // the merge-ready check reads the plain heading only, so that recorded answers never stand for our own run
  const heading = `## Figures golden set${values.answers === undefined ? "" : ", recorded answers"}`;
  const local = await localLines(env[LOCAL_TIER_ENV], extraction);
  return { code: pass ? 0 : 1, text: `${[heading, "", ...lines, ...local].join("\n")}\n` };
}
