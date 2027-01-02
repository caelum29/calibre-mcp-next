// What every Embedder does: the hash embedder of the tests, the adapter in CI, and the real model on the Mac.
import { describe, expect, it } from "vitest";
import type { Embedder, PassageEmbedder } from "../../src/app/ports/embedder.js";
import { dot } from "../../src/domain/ranking/vector.js";

const FELINE = "A cat is a small domestic animal that purrs.";
const FORCE = "Quantum chromodynamics describes the strong nuclear force.";

export function embedderContract(embedder: () => Embedder): void {
  const passages = async (): Promise<PassageEmbedder> => {
    const loaded = await embedder().forPassages();
    if (!loaded.ok) throw new Error(JSON.stringify(loaded.error));
    return loaded.value;
  };
  const embed = async (texts: readonly string[]): Promise<Float32Array[]> => {
    const { embedPassages } = await passages();
    const embedded = await embedPassages(texts);
    if (!embedded.ok) throw new Error(JSON.stringify(embedded.error));
    return embedded.value;
  };
  const question = async (text: string): Promise<Float32Array> => {
    const vector = await embedder().embedQuery(text);
    if (!vector.ok) throw new Error(JSON.stringify(vector.error));
    return vector.value;
  };

  describe("Embedder contract", () => {
    it("gives vectors of length 1 and of the dimension it says", async () => {
      const { dimension } = embedder().description;
      for (const vector of [await question("a cat"), ...(await embed([FELINE, FORCE]))]) {
        expect(vector).toHaveLength(dimension);
        expect(dot(vector, vector)).toBeCloseTo(1, 5);
      }
    });

    it("puts a question nearer to the text that answers it", async () => {
      const asked = await question("Which domestic animal purrs?");
      const [near, far] = (await embed([FELINE, FORCE])).map((vector) => dot(asked, vector));
      expect(near).toBeGreaterThan(far ?? Number.NaN);
    });

    it("gives one vector per text, in their order, also of more texts than one batch holds", async () => {
      const texts = Array.from({ length: 12 }, (_, i) => (i === 11 ? FORCE : FELINE));
      const [force = new Float32Array()] = await embed([FORCE]);
      const cosines = (await embed(texts)).map((vector) => dot(vector, force));
      expect(cosines).toHaveLength(12);
      expect(cosines[11]).toBeGreaterThan(0.99);
      expect(Math.max(...cosines.slice(0, 11))).toBeLessThan(0.95);
      expect(await embed([])).toEqual([]);
    });

    it("counts the two special tokens in", async () => {
      const { countTokens } = await passages();
      expect(countTokens("")).toBe(2);
      expect(countTokens(FELINE)).toBeGreaterThan(countTokens("A cat"));
    });

    it("names the library that runs the model", async () => {
      expect((await passages()).modelLibrary).not.toBe("");
    });

    it("embeds nothing for a cancelled call, and answers the next one", async () => {
      const { embedPassages } = await passages();
      expect(await embedPassages([FELINE], AbortSignal.abort())).toEqual({
        ok: false,
        error: { code: "conversion_aborted" },
      });
      expect(await embed([FELINE])).toHaveLength(1);
    });
  });
}
