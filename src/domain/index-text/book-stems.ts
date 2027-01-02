// The stems of one Book that the keyword half of the Index stores.
import type { LanguageId, LanguageStemmer } from "../language/language-pack.js";

/** The texts of a Book that are stemmed, and the language they are stemmed in. */
interface BookToStem {
  title: string;
  authors: readonly string[];
  language?: LanguageId | undefined;
  metadataText: string;
  /** The texts of its Chunks. */
  chunks: readonly string[];
}

/** The stems of a Book. */
export interface BookStems {
  /** Of title and authors, which the keyword half sees beside every Chunk. */
  name: string;
  metadata: string;
  /** One per Chunk, in their order. */
  chunks: string[];
}

/** Every text of a Book stemmed in the Book's language. */
export function bookStems(_book: BookToStem, _stemmer: LanguageStemmer): BookStems {
  throw new Error("not implemented");
}
