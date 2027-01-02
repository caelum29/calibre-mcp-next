// Embedder adapter: multilingual-e5-small on transformers.js, ported from the Old server's src/semantic/embedder.ts.
import type { Embedder } from "../../app/ports/embedder.js";
import type { ModelSource } from "./lazy-model.js";

export function createTransformersEmbedder(source: ModelSource): Embedder {
  const notImplemented = () => Promise.reject(new Error(`not implemented: ${source.files.folder()}`));
  return { description: { model: "", dimension: 0 }, embedQuery: notImplemented, forPassages: notImplemented };
}
