// The Outline of a Book text (GLOSSARY): its sections with titles, nesting, character ranges and
// whether each is Front matter, from the PDF outline, else the EPUB table of contents, else the
// chapter detector. Pure: the outline sources are read by an adapter and passed in.
import type { DetectOptions } from "./structure/chapters.js";
import { frontMatterEnd } from "./structure/front-matter.js";
import { isFrontMatterSpan } from "./structure/matter-kind.js";
import { bookSections, type SectionSource } from "./structure/sections.js";

/** One section of the Outline, in Book text coordinates. */
export interface OutlineSection {
  title: string;
  /** Nesting depth, 1 = top level. */
  level: number;
  charStart: number;
  /** Start of the next section at the same or a higher level; the text's end for the last. */
  charEnd: number;
  /** Index of the parent section in the same list; null at the top level. */
  parent: number | null;
  /** Before the body: cover, title page, contents, preface. */
  frontMatter: boolean;
}

/** The Outline; `source` is null when no structure was found. */
export interface Outline {
  source: SectionSource | null;
  /** Where the body starts; 0 when there is no Front matter. */
  frontMatterEnd: number;
  sections: OutlineSection[];
}

/** The Outline of `text`, given the PDF outline or EPUB table of contents read from its Format. */
export function buildOutline(text: string, sources: DetectOptions): Outline {
  // No chunks here: the matter kind of a chunk is the index's business, Front matter is the Outline's.
  const { source, sections } = bookSections(text, sources, { chunks: [], kinds: [] });
  if (source === null) return { source, frontMatterEnd: 0, sections: [] };
  const end = frontMatterEnd(text, sources);
  return {
    source,
    frontMatterEnd: end,
    sections: sections.map(({ title, level, charStart, charEnd, parent }) => ({
      title,
      level,
      charStart,
      charEnd,
      parent,
      frontMatter: isFrontMatterSpan({ charStart, charEnd }, end),
    })),
  };
}
