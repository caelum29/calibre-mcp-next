// What every Reranker does: the fake one, the adapter in CI, and the real model on the Mac.
import { describe, expect, it } from "vitest";
import type { Reranker } from "../../src/app/ports/reranker.js";

const QUESTION = "How does ownership work in Rust?";
/** The text that answers the question; a fake scores it above the others. */
export const ANSWERS = "Ownership in Rust: how each value has a single owner, and how borrowing does not move it.";
const RECIPE = "A recipe for chocolate cookies with brown butter.";
const TIDE = "The tide turns twice a day.";

export function rerankerContract(reranker: () => Reranker): void {
  const scoresOf = async (texts: readonly string[]): Promise<number[]> => {
    const scores = await reranker().rerank(QUESTION, texts);
    if (!scores.ok) throw new Error(JSON.stringify(scores.error));
    return scores.value;
  };

  describe("Reranker contract", () => {
    it("gives one score from 0 to 1 per text, in their order, the highest to the text that answers", async () => {
      const scores = await scoresOf([RECIPE, ANSWERS, TIDE]);
      expect(scores).toHaveLength(3);
      expect(scores.every((score) => score >= 0 && score <= 1)).toBe(true);
      const [recipe, answers, tide] = scores;
      expect(answers).toBeGreaterThan(recipe ?? Number.NaN);
      expect(answers).toBeGreaterThan(tide ?? Number.NaN);
    });

    it("gives a text the same score whatever stands beside it", async () => {
      const [alone] = await scoresOf([ANSWERS]);
      expect((await scoresOf([RECIPE, TIDE, ANSWERS]))[2]).toBe(alone);
    });

    it("gives no score for no text", async () => {
      expect(await scoresOf([])).toEqual([]);
    });

    it("scores nothing for a cancelled call, and answers the next one", async () => {
      expect(await reranker().rerank(QUESTION, [ANSWERS], AbortSignal.abort())).toEqual({
        ok: false,
        error: { code: "conversion_aborted" },
      });
      expect(await scoresOf([ANSWERS])).toHaveLength(1);
    });
  });
}
