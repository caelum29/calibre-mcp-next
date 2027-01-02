// Embedder adapter: multilingual-e5-small on transformers.js, ported from the Old server's src/semantic/embedder.ts.
import type { Embedder } from "../../app/ports/embedder.js";
import { PASSAGE_PREFIX } from "../../domain/index-text/chunks.js";
import { ok } from "../../domain/kernel/result.js";
import { EMBEDDER_FILES } from "../../domain/models/model-pins.js";
import { l2normalize } from "../../domain/ranking/vector.js";
import { lazyModel, type ModelLibrary, type ModelSource, type TextPipeline } from "./lazy-model.js";

const DESCRIPTION = { model: "Xenova/multilingual-e5-small", dimension: 384 };

/** What the card of e5 demands before a question; without it the question is embedded as a passage. */
const QUERY_PREFIX = "query: ";

/** Passages per run: all of a long Book at once would not fit in memory. */
const BATCH = 10;

interface E5 {
  pipeline: TextPipeline;
  modelLibrary: string;
}

async function openE5(library: ModelLibrary, repository: string): Promise<E5> {
  const { version, backends } = library.env;
  return {
    pipeline: await library.pipeline("feature-extraction", repository, { dtype: "q8" }),
    modelLibrary: `@huggingface/transformers ${version}, ONNX Runtime ${backends.onnx.versions?.node}`,
  };
}

function toVector(row: readonly number[]): Float32Array {
  const { dimension } = DESCRIPTION;
  if (row.length !== dimension) throw new Error(`it gave a vector of ${row.length} numbers, not ${dimension}`);
  return l2normalize(Float32Array.from(row));
}

async function embed(pipeline: TextPipeline, texts: string[]): Promise<Float32Array[]> {
  return (await pipeline(texts, { pooling: "mean", normalize: true })).tolist().map(toVector);
}

function batchesOf(texts: readonly string[]): string[][] {
  const count = Math.ceil(texts.length / BATCH);
  return Array.from({ length: count }, (_, i) => texts.slice(i * BATCH, (i + 1) * BATCH));
}

/** The e5 model of the models folder. Nothing is read before the first call. */
export function createTransformersEmbedder(source: ModelSource): Embedder {
  const model = lazyModel({ pins: EMBEDDER_FILES, ...source }, openE5);
  return {
    description: DESCRIPTION,
    embedQuery: async (text) => {
      const loaded = await model.load();
      if (!loaded.ok) return loaded;
      return model.attempt(async () => {
        const [vector] = await embed(loaded.value.pipeline, [QUERY_PREFIX + text]);
        if (vector === undefined) throw new Error("it gave no vector");
        return vector;
      });
    },
    forPassages: async () => {
      const loaded = await model.load();
      if (!loaded.ok) return loaded;
      const { pipeline, modelLibrary } = loaded.value;
      return ok({
        modelLibrary,
        countTokens: (text) => pipeline.tokenizer.encode(text).length,
        embedPassages: async (texts, signal) => {
          const inputs = batchesOf(texts.map((text) => PASSAGE_PREFIX + text));
          const batches = await model.attemptEach({ inputs, signal }, (batch) => embed(pipeline, batch));
          return batches.ok ? ok(batches.value.flat()) : batches;
        },
      });
    },
  };
}
