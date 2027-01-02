// Port of the model that turns a text into a vector.

/** What the Index remembers of the model that made its vectors: those of another one cannot be compared with them. */
export interface EmbedderDescription {
  /** The model's id. */
  model: string;
  /** How many numbers a vector has. */
  dimension: number;
}

/** Turns texts into vectors of length 1, so that a dot product is their cosine. */
export interface Embedder {
  readonly description: EmbedderDescription;
  /** How many tokens the model makes of a text, its special tokens counted in. */
  countTokens(text: string): number;
  /** The vector of a question; it is not the one the same words get as a passage. */
  embedQuery(text: string): Promise<Float32Array>;
  /** The vectors of texts of the Index, in their order. */
  embedPassages(texts: readonly string[]): Promise<Float32Array[]>;
}
