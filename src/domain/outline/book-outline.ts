// The Outline of a Book text (GLOSSARY): its sections with titles, nesting, character ranges and
// whether each is Front matter, from the PDF outline, else the EPUB table of contents, else the
// chapter detector. Pure: the Outline sources are read by an adapter and passed in.
import type { DetectOptions } from "./chapters.js";
import type { OutlineSources } from "./outline-sources.js";
import { placedFrontMatterEnd } from "./structure/front-matter.js";
import { isFrontMatterSpan } from "./structure/matter-kind.js";
import { MAX_SECTION_LEVEL } from "./section-depth.js";
import { bookSections, sectionPathAt, type SectionSource } from "./structure/sections.js";
import { UNTRUSTED_FENCE_LEGEND } from "../book-text/untrusted-fence.js";

/** One section of the Outline, in Book text coordinates. */
// The tool maps the Outline to its structuredContent.
export type OutlineSection = {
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
};

/** The Outline; `source` is null when no structure was found. */
export type Outline = {
  source: SectionSource | null;
  /** Where the body starts; 0 when there is no Front matter. */
  frontMatterEnd: number;
  sections: OutlineSection[];
};

/** The chapter detector's input for the Outline sources one Format carries. */
function detectOptionsOf({ pdfOutline, epubToc }: OutlineSources): DetectOptions {
  return { ...(pdfOutline && { outline: pdfOutline }), ...(epubToc && { epubToc }) };
}

/** The Outline of `text`, given the PDF outline or EPUB table of contents read from its Format. */
export function buildOutline(text: string, outlineSources: OutlineSources): Outline {
  // One placement pass: the sections and the Front matter end come from the same source (#127).
  const { source, sections } = bookSections(text, detectOptionsOf(outlineSources));
  if (source === null) return { source, frontMatterEnd: 0, sections: [] };
  const end = placedFrontMatterEnd(text, { source, sections });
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

/** The index of the deepest section holding the character at `offset`; null when no section does. */
export function sectionIndexAt(outline: Outline, offset: number): number | null {
  const deepest = sectionPathAt(outline.sections, offset).at(-1);
  return deepest ? outline.sections.indexOf(deepest) : null;
}

/** The title of the deepest section holding the character at `offset`; null when no section does. */
export const sectionTitleAt = (outline: Outline, offset: number): string | null =>
  sectionPathAt(outline.sections, offset).at(-1)?.title ?? null;

/** The Outline of one Book, with what it was built from: what the tool reports. */
export type BookOutlineView = Outline & {
  libraryId: string;
  bookId: number;
  format: string;
  totalChars: number;
};

/** Most sections a result shows: about 70 characters a line, in both channels, so 150 lines stay near the ADR-0010 budget of 8K tokens. */
export const MAX_OUTLINE_SECTIONS = 150;

/** How much of an Outline a result shows. */
export interface OutlineLimits {
  /** Deepest level kept, 1 = top level only. */
  maxLevel: number;
  /** Most sections kept, in document order (ADR-0010 result budget). */
  maxSections: number;
}

/**
 * The Outline down to `maxLevel` and at most `maxSections`, with `totalSections` counting all of
 * them. Parent indices are renumbered: a parent is shallower and earlier than its child, so it is
 * always kept with it.
 */
export function limitOutline<T extends Outline>(outline: T, limits: OutlineLimits): T & { totalSections: number } {
  const kept = outline.sections.flatMap((s, i) => (s.level <= limits.maxLevel ? [i] : [])).slice(0, limits.maxSections);
  const newIndex = new Map(kept.map((old, i) => [old, i]));
  const sections = kept.flatMap((old) => {
    const s = outline.sections[old];
    return s ? [{ ...s, parent: s.parent === null ? null : (newIndex.get(s.parent) ?? null) }] : [];
  });
  return { ...outline, sections, totalSections: outline.sections.length };
}

const SOURCE_WORDS = {
  "pdf-outline": "the PDF outline",
  "epub-toc": "the EPUB table of contents",
  chapters: "chapter headings found in the text",
} as const;

// Line i of either channel is section i (#147): a line break inside a title would shift the rest.
const LINE_BREAK = /\s*[\n\r\u2028\u2029]\s*/g;
const oneLine = (title: string): string => title.replaceAll(LINE_BREAK, " ");

/** One section as a line: its numbers first, the title (Book text) last, so a title cannot pose as them. */
function sectionLine(s: OutlineSection, i: number): string {
  const parent = s.parent === null ? "" : `, parent ${s.parent}`;
  const front = s.frontMatter ? ", front matter" : "";
  return `${i}. level ${s.level}${parent}, chars ${s.charStart}–${s.charEnd}${front}: ${oneLine(s.title)}`;
}

/** How to see the sections a limited result left out; empty when it shows them all. */
function restHint(view: Outline & { totalSections: number }): string {
  if (view.sections.length === view.totalSections) return "";
  const deepest = Math.max(0, ...view.sections.map((s) => s.level));
  return `, down to level ${deepest}; pass a higher max_level (up to ${MAX_SECTION_LEVEL}) for the rest`;
}

/** The text of an Outline result: a header, then the sections inside the Untrusted fence. */
export function formatOutline(
  view: BookOutlineView & { totalSections: number },
  fence: { wrap(text: string): string },
): string {
  const { libraryId, bookId, format, totalChars, source } = view;
  const book = `Book ${bookId} in ${libraryId} (${format}, ${totalChars} characters)`;
  if (source === null || view.sections.length === 0) {
    return (
      `${book} has no Outline: no PDF outline, table of contents or chapter headings to build one from. ` +
      `Read it from the start (offset ${view.frontMatterEnd}) with calibre_read_book.`
    );
  }
  return [
    `Outline of ${book}: ${view.sections.length} of ${view.totalSections} sections from ${SOURCE_WORDS[source]} ` +
      `(${source})${restHint(view)}. ` +
      `The body starts at character ${view.frontMatterEnd}; sections before it are marked front matter.`,
    `${UNTRUSTED_FENCE_LEGEND} Each line gives the section's level, parent and character range; ` +
      "read a section with calibre_read_book at its start offset.",
    fence.wrap(view.sections.map(sectionLine).join("\n")),
  ].join("\n");
}

/**
 * The `titles` field of the tool's structuredContent: every listed title on one line, in sections
 * order, inside the fence, so the result carries one fence per channel (#147); empty, unfenced,
 * without sections, as the text then has no fence either.
 */
export function outlineTitles(view: Outline, fence: { wrap(text: string): string }): string {
  if (view.sections.length === 0) return "";
  return fence.wrap(view.sections.map((s) => oneLine(s.title)).join("\n"));
}
