// The ranking `pnpm eval --gate` asks, tier by tier. The model tiers run on the models that `models download` left on
// this computer.

import { createTransformersEmbedder } from "../../../src/adapters/models/transformers-embedder.js";
import { createTransformersReranker } from "../../../src/adapters/models/transformers-reranker.js";
import { createDataDir } from "../../../src/adapters/storage/data-dir.js";
import { createModelFiles, modelsDirPath } from "../../../src/adapters/storage/model-files.js";
import type { ModelRunError } from "../../../src/domain/models/model-error.js";
import { hashEmbedder } from "../../fakes/hash-embedder.js";
import { corpusRanking } from "./corpus-ranking.js";
import type { Connect } from "./ranking.js";

const files = createModelFiles(modelsDirPath(process.env, createDataDir(process.env)));
// one of each for both model tiers, so that the models are loaded once
const embedder = createTransformersEmbedder({ files });
const reranker = createTransformersReranker({ files });

function whyNot(error: ModelRunError): string {
  if (error.code === "models_missing") return `the models are missing from ${files.folder()}`;
  return error.code === "models_unusable" ? `${error.path}: ${error.reason}` : error.code;
}

export const connected: Connect = async (tier) => {
  if (tier === "hash") return { ranking: corpusRanking({ embedder: hashEmbedder }) };
  // tried here: a search only answers in a rougher order without its rerank, and every list of the tier would differ
  const loaded = await embedder.forPassages();
  if (!loaded.ok) return { missing: whyNot(loaded.error) };
  if (tier === "rerank-off") return { ranking: corpusRanking({ embedder }) };
  const scored = await reranker.rerank("a question", ["a text"]);
  return scored.ok ? { ranking: corpusRanking({ embedder, reranker }) } : { missing: whyNot(scored.error) };
};
