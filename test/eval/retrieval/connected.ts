// The ranking `pnpm eval --gate` asks, tier by tier.

import { hashEmbedder } from "../../fakes/hash-embedder.js";
import { corpusRanking } from "./corpus-ranking.js";
import type { Connect } from "./ranking.js";

export const connected: Connect = (tier) =>
  Promise.resolve(
    tier === "hash"
      ? { ranking: corpusRanking({ embedder: hashEmbedder }) }
      : { missing: "the models are not connected yet (#992)" },
  );
