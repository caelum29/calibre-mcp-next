// Reranker adapter: bge-reranker-v2-m3 on transformers.js, ported from the Old server's src/semantic/reranker.ts.
import type { Reranker } from "../../app/ports/reranker.js";
import type { ModelSource } from "./lazy-model.js";

export function createTransformersReranker(source: ModelSource): Reranker {
  return { rerank: () => Promise.reject(new Error(`not implemented: ${source.files.folder()}`)) };
}
