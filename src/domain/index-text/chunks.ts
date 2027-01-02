// The Chunks (GLOSSARY) of one Book text, and the text that is embedded for each. The borders and the
// budget are ported from the Old server's src/semantic/book-encoder.ts, whose Book text held the markers itself.
import { matterKinds, type MatterKind, type PlacedChunk } from "../outline/matter-kind.js";
import type { BookPlaces } from "../outline/place.js";
import { chunkForEmbeddingAsync } from "./chunk-cuts.js";
import { markFigures, type TextWithFigures } from "./marked-text.js";

/** One Chunk: its text holds the Figure markers, `charStart` and `charEnd` are its span in the clean Book text. */
export interface Chunk extends PlacedChunk {
  /** Its span in the text with markers; longer than the clean one where the Chunk holds a marker or a part of one. */
  marked: { start: number; end: number };
  matterKind: MatterKind;
  /** What the clean Book text holds at its span, which is what an agent is shown. */
  cleanText: string;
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

/** The window of the embedder, multilingual-e5-small. */
const MAX_TOKENS = 512;

/** What the embedder puts before every text of the Index, as the card of e5 demands. */
export const PASSAGE_PREFIX = "passage: ";

/** What a Chunk may hold at least: a very long title must not leave it next to nothing. */
const MIN_TOKEN_BUDGET = 64;

/** The line before every embedded Chunk. */
const contextLine = ({ title, authors }: NamedBook): string => `[${title} › ${authors.join(", ")}]\n`;

/**
 * The text that is embedded for a Chunk or a Caption: title and authors first, as a Chunk alone often does not say
 * what it is about.
 */
export const embeddedText = (book: NamedBook, text: string): string => contextLine(book) + text;

/** The Chunks of one Book text, in its order. It pauses for the event loop, as counting tokens is slow. */
export async function bookChunks(book: BookToCut, { countTokens, places }: ChunkOptions): Promise<Chunk[]> {
  const marked = markFigures(book);
  const cuts = await chunkForEmbeddingAsync(marked.text, {
    budget: Math.max(MIN_TOKEN_BUDGET, MAX_TOKENS - countTokens(PASSAGE_PREFIX + contextLine(book))),
    lengthFn: countTokens,
    ...(book.language === undefined ? null : { locale: book.language }),
  });
  const placed = cuts.map(({ body, charStart, charEnd }) => ({
    text: body,
    charStart: marked.toClean(charStart),
    charEnd: marked.toClean(charEnd),
    marked: { start: charStart, end: charEnd },
  }));
  const kinds = matterKinds(places, { totalChars: book.text.length, chunks: placed });
  return placed.map((chunk, i) => ({
    ...chunk,
    matterKind: kinds[i] ?? "body",
    cleanText: book.text.slice(chunk.charStart, chunk.charEnd),
  }));
}
