// Port of the model that scores how well a text answers a question, which orders what the two halves found.
import type { Result } from "../../domain/kernel/result.js";

/** Why no text got a score; the search then keeps its fused order. */
export interface RerankError {
  code: "models_unusable";
}

/** Scores texts against a question. */
export interface Reranker {
  /** One score from 0 to 1 per text, in their order. */
  rerank(question: string, texts: readonly string[]): Promise<Result<number[], RerankError>>;
}
