// Reranker adapter: bge-reranker-v2-m3 on transformers.js, ported from the Old server's src/semantic/reranker.ts.
import type { Reranker } from "../../app/ports/reranker.js";
import { err, ok } from "../../domain/kernel/result.js";
import { RERANKER_FILES } from "../../domain/models/model-pins.js";
import {
  lazyModel,
  type ModelLibrary,
  type ModelSource,
  type PairClassifier,
  type PairTokenizer,
} from "./lazy-model.js";

/** A pair is cut here. A Chunk fits the 512 tokens of the embedder, so only the end of the longest ones is lost. */
const MAX_TOKENS = 512;

interface Bge {
  tokenizer: PairTokenizer;
  classifier: PairClassifier;
}

async function openBge(library: ModelLibrary, repository: string): Promise<Bge> {
  return {
    tokenizer: await library.AutoTokenizer.from_pretrained(repository),
    classifier: await library.AutoModelForSequenceClassification.from_pretrained(repository, { dtype: "q8" }),
  };
}

async function scoreOf({ tokenizer, classifier }: Bge, question: string, text: string): Promise<number> {
  const options = { padding: true, truncation: true, max_length: MAX_TOKENS };
  const { logits } = await classifier(tokenizer([question], { text_pair: [text], ...options }));
  const score = logits.sigmoid().tolist()[0]?.[0];
  if (score === undefined) throw new Error("it gave no score");
  return score;
}

/** The bge model of the models folder. Nothing is read before the first call with a text. */
export function createTransformersReranker(source: ModelSource): Reranker {
  const model = lazyModel({ pins: RERANKER_FILES, ...source }, openBge);
  return {
    rerank: async (question, texts, signal) => {
      if (texts.length === 0) return ok([]);
      if (signal?.aborted) return err({ code: "conversion_aborted" });
      const loaded = await model.load();
      if (!loaded.ok) return loaded;
      // one pair per run: in a batch the padding moves a pair's q8 score by what stands beside it (calibre-mcp #98)
      return model.attemptEach({ inputs: texts, signal }, (text) => scoreOf(loaded.value, question, text));
    },
  };
}
