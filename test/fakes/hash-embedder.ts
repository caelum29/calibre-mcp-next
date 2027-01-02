// An Embedder without a model: a text's words counted into 384 slots. It knows words and no meaning, and gives the
// same vector on every computer. Ported from the Old server's test/eval/retrieval/hash-embedder.ts.
import type { Embedder } from "../../src/app/ports/embedder.js";
import { err, ok } from "../../src/domain/kernel/result.js";
import { l2normalize } from "../../src/domain/ranking/vector.js";

const DIMENSION = 384;
const WORD = /[\p{L}\p{N}_]+/gu;

/** FNV-1a, 32 bits. */
function fnv1a(s: string): number {
  let h = 0x81_1c_9d_c5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01_00_01_93);
  }
  return h >>> 0;
}

/** The vector of a text, the same for a question and a passage. */
export function hashVector(text: string): Float32Array {
  const v = new Float32Array(DIMENSION);
  for (const [word] of text.toLowerCase().matchAll(WORD)) {
    const slot = fnv1a(word) % DIMENSION;
    v[slot] = (v[slot] ?? 0) + 1;
  }
  if (!v.some(Boolean)) v[0] = 1; // a text without words still needs a length of 1
  return l2normalize(v);
}

/** How many tokens it makes of a text: its words, and two special ones as a real tokenizer adds. */
export const hashEmbedderTokens = (text: string): number => (text.match(WORD)?.length ?? 0) + 2;

export const hashEmbedder: Embedder = {
  description: { model: "hash", dimension: DIMENSION },
  embedQuery: (text) => Promise.resolve(ok(hashVector(text))),
  forPassages: () =>
    Promise.resolve(
      ok({
        modelLibrary: "hash",
        countTokens: hashEmbedderTokens,
        embedPassages: (texts, signal) =>
          Promise.resolve(signal?.aborted ? err({ code: "conversion_aborted" }) : ok(texts.map(hashVector))),
      }),
    ),
};
