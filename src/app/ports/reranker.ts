// Port of the model that scores how well a text answers a question, which orders what the two halves found.
import type { Result } from "../../domain/kernel/result.js";
import type { ModelRunError } from "../../domain/models/model-error.js";

/** Scores texts against a question. It loads its model and fails as the `Embedder` does; a failure costs a search its order, not its answer. */
export interface Reranker {
  /** One score from 0 to 1 per text, in their order. Once `signal` is cancelled no further text is scored. */
  rerank(question: string, texts: readonly string[], signal?: AbortSignal): Promise<Result<number[], ModelRunError>>;
}
