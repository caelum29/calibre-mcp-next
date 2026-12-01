// What a tool-selection eval run costs (#25): its tokens priced per model. Prices are the Claude API's
// first-party list prices in US dollars per million tokens (claude-api skill, cached 2026-11-03);
// cache writes are the 5-minute rate, 1.25 times input. A model not listed has no price.
import type { Usage } from "./run.mjs";

/** US dollars per million tokens. */
interface Price {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

const PRICES = new Map<string, Price>([
  // Haiku 5.5's cache-read price is not listed; 0.1 times input, as for the models that list one
  ["claude-haiku-5-5", { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 }],
  ["claude-sonnet-5-5", { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 }],
  ["claude-opus-5-5", { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 }],
]);

/** The models with a price, for the CLI's usage line. */
export const PRICED_MODELS: readonly string[] = [...PRICES.keys()];

/** The dollars `usage` cost on `model`, to a millionth of a dollar; undefined when it has no price. */
export function costOf(model: string, usage: Usage): number | undefined {
  const price = PRICES.get(model);
  if (price === undefined) return undefined;
  const micro =
    usage.inputTokens * price.input +
    usage.outputTokens * price.output +
    usage.cacheReadTokens * price.cacheRead +
    usage.cacheWriteTokens * price.cacheWrite;
  return Math.round(micro) / 1_000_000;
}
