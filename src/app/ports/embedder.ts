// Port of the model that turns a text into a vector.
import type { Result } from "../../domain/kernel/result.js";
import type { ModelError, ModelRunError } from "../../domain/models/model-error.js";

/** What the Index remembers of the model that made its vectors: those of another one cannot be compared with them. */
export interface EmbedderDescription {
  /** The model's id. */
  model: string;
  /** How many numbers a vector has. */
  dimension: number;
}

/**
 * Turns texts into vectors of length 1, so that a dot product is their cosine. The model is loaded when it is first
 * needed. A failure is never remembered: the next call looks at the model files again.
 */
export interface Embedder {
  /** Known before the model is loaded. */
  readonly description: EmbedderDescription;
  /** The vector of a question; it is not the one the same words get as a passage. */
  embedQuery(text: string): Promise<Result<Float32Array, ModelError>>;
  /** The loaded model, for the texts of the Index. */
  forPassages(): Promise<Result<PassageEmbedder, ModelError>>;
}

/** DI token for {@link Embedder}. */
export const EMBEDDER = Symbol("Embedder");

/** What cuts and embeds the texts of the Index. */
export interface PassageEmbedder {
  /** The versions of the library that runs the model, as loaded; the Index records them per Book (ADR-0066). */
  readonly modelLibrary: string;
  /** How many tokens the model makes of a text, its special tokens counted in. */
  readonly countTokens: (text: string) => number;
  /** The vectors of `texts`, in their order. Once `signal` is cancelled no further batch is started. */
  readonly embedPassages: (
    texts: readonly string[],
    signal?: AbortSignal,
  ) => Promise<Result<Float32Array[], ModelRunError>>;
}
