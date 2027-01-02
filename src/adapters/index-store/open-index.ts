// Opens the SQLite file that holds the Index of one Library, and makes it when it is new.
import type { DatabaseSync } from "node:sqlite";
import type { EmbedderDescription } from "../../app/ports/embedder.js";

/** What a new Index stores about itself. */
export interface IndexIdentity {
  libraryId: string;
  /** Of the model that makes its vectors. */
  embedder: EmbedderDescription;
}

/** A connection to the Index in `file`; `:memory:` gives one that ends with its connection. */
export function openIndex(_file: string, _identity: IndexIdentity): DatabaseSync {
  throw new Error("not implemented");
}
