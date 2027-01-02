// The Chunks (GLOSSARY) of one Book text, and the text that is embedded for each. Borders as the Old server's
// src/semantic/book-encoder.ts cuts them; the way back to the clean Book text is not ported.
import type { MatterKind, PlacedChunk } from "../outline/matter-kind.js";
import type { BookPlaces } from "../outline/place.js";
import type { TextWithFigures } from "./marked-text.js";

/** One Chunk: its text holds the Figure markers, `charStart` and `charEnd` are its span in the clean Book text. */
export interface Chunk extends PlacedChunk {
  /** Its span in the text with markers; longer than the clean one where the Chunk holds a marker or a part of one. */
  marked: { start: number; end: number };
  matterKind: MatterKind;
}

/** What an embedded text says of its Book. */
interface NamedBook {
  title: string;
  authors: readonly string[];
}

/** What the Chunks of a Book are cut from. */
export interface BookToCut extends TextWithFigures, NamedBook {
  /** The language of the text, as a BCP 47 tag; undefined when it is not known. */
  language?: string | undefined;
}

/** What the Chunks of a Book take from elsewhere. */
export interface ChunkOptions {
  /** How many tokens the embedder's tokenizer makes of a text, its special tokens counted in. */
  countTokens: (text: string) => number;
  /** Built from the same Book text. It decides the Matter kinds and no border. */
  places: BookPlaces;
}

/** The text that is embedded for a Chunk or a Caption: title and authors first. */
export const embeddedText = (_book: NamedBook, _text: string): string => {
  throw new Error("not implemented");
};

/** The Chunks of one Book text, in its order. */
export function bookChunks(_book: BookToCut, _options: ChunkOptions): Promise<Chunk[]> {
  throw new Error("not implemented");
}
