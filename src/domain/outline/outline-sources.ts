// Outline sources (GLOSSARY, ADR-0023): what one Format file carries towards its Outline, read once
// when the Book text is converted and cached with it. Only a PDF or an EPUB carries any.
import type { EpubToc } from "./epub-toc.js";
import type { OutlineEntry } from "./pdf-outline.js";

/** The PDF outline (bookmarks) or EPUB table of contents of one Format; `{}` when it has neither. */
export interface OutlineSources {
  pdfOutline?: OutlineEntry[];
  /** Anchored in the normalised Book text. */
  epubToc?: EpubToc;
}

// every other Format goes straight to the chapter detector
const OUTLINE_FORMATS: ReadonlySet<string> = new Set(["pdf", "epub"]);

/** Whether a Format (lower case) can carry Outline sources, so reading its file is worth it. */
export const carriesOutlineSources = (format: string): boolean => OUTLINE_FORMATS.has(format);
