// The Matter kind (GLOSSARY) of each Chunk of a Book text, and what other groups may ask about one.
import { sectionPathAt, type BookPlaces } from "./place.js";
import { classifyChunk, isFrontMatterSpan, type MatterKind } from "./structure/matter-kind.js";

export { BODY_KIND, isStrongMatter, MATTER_KINDS, matterKindOf, type MatterKind } from "./structure/matter-kind.js";

/** A Chunk: where it lies in the clean Book text, and its text as the Index sees it, with Figure markers. */
export interface PlacedChunk {
  charStart: number;
  charEnd: number;
  text: string;
}

/** The Chunks of one Book text. */
export interface BookChunks {
  /** Length of the clean Book text. */
  totalChars: number;
  chunks: readonly PlacedChunk[];
}

/** The Matter kind of every Chunk, in their order. `places` is built from the same Book text. */
export function matterKinds(places: BookPlaces, { totalChars, chunks }: BookChunks): MatterKind[] {
  return chunks.map((chunk) =>
    classifyChunk(chunk.text, {
      position: chunk.charStart / totalChars,
      // a Chunk that is only a Figure marker has an empty span: at the very end of the Front matter it is body
      inFront: chunk.charStart < places.frontMatterEnd && isFrontMatterSpan(chunk, places.frontMatterEnd),
      titles: sectionPathAt(places.sections, chunk.charStart).map((section) => section.title),
    }),
  );
}
