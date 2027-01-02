// The Place of an offset (GLOSSARY, ADR-0059): which section of the Outline holds it and, in a PDF, on
// which page it stands. The one code that answers this, from one plain value built once per Book text.
import type { ConverterLabel } from "../book-text/converter-label.js";
import { scanPageStarts } from "../book-text/page-offsets.js";
import { oneLine } from "../kernel/one-line.js";
import { buildOutline, type OutlineSection } from "./book-outline.js";
import type { OutlineSources } from "./outline-sources.js";

/** How many title levels a Section label names. */
const LABEL_LEVELS = 3;

/** What the Place of any offset of one Book text is answered from: data only, so it can be stored as JSON. */
export interface BookPlaces {
  sections: OutlineSection[];
  /** Where the body starts, by the Outline; 0 without Front matter. */
  frontMatterEnd: number;
  /** Where each page starts, page 1 first; null when the pages are not known. */
  pageStarts: number[] | null;
}

/** The innermost section that holds an offset. */
export interface PlaceSection {
  /** The Section label: the last 3 title levels, outer title first. */
  label: string[];
  start: number;
  end: number;
  /** Its index in the `sections` it was found in: two may share a title. */
  index: number;
}

/** Where an offset stands; what is not known is null. */
export interface Place {
  section: PlaceSection | null;
  /** The number of the PDF page, from 1. */
  pageLabel: number | null;
}

/** A Book text with what its Place is found from. */
export interface PlacedText {
  /** Lower case. */
  format: string;
  text: string;
  outlineSources: OutlineSources;
  converter?: ConverterLabel | undefined;
}

/** A Section label as one line of text; its titles are Book text, so a result shows it inside a fence. */
export const sectionLabelLine = (label: readonly string[]): string => label.map(oneLine).join(" › ");

/** Where one page's text lies in a PDF's Book text: `[start, end)`, the page break after it left out. */
export interface PageSpan {
  start: number;
  end: number;
}

/** The sections, Front matter end and page starts of one Book text: built once per call, then asked for any offset. */
export function bookPlaces({ format, text, outlineSources, converter }: PlacedText): BookPlaces {
  const { sections, frontMatterEnd } = buildOutline(text, outlineSources, converter);
  return {
    sections,
    frontMatterEnd,
    // a form feed in another Format is not a page break
    pageStarts: format === "pdf" ? pdfPageStarts(text) : null,
  };
}

/**
 * pdftotext ends every page with `\f`, the last one and the only one too, so a text that ends in a page
 * break has no page after it. ebook-convert, used when poppler is missing, writes none: pages unknown.
 */
function pdfPageStarts(text: string): number[] | null {
  const starts = scanPageStarts(text);
  if (starts.length < 2) return null;
  return starts.at(-1) === text.length ? starts.slice(0, -1) : starts;
}

/** The Place of the character at `offset`, which lies in the Book text `places` was built from. */
export function placeAt({ sections, pageStarts }: BookPlaces, offset: number): Place {
  const path = sectionPathAt(sections, offset);
  const innermost = path.at(-1);
  return {
    section: innermost
      ? {
          label: path.slice(-LABEL_LEVELS).map((section) => section.title),
          start: innermost.charStart,
          end: innermost.charEnd,
          index: sections.indexOf(innermost),
        }
      : null,
    pageLabel: pageStarts && pageLabelAt(pageStarts, offset),
  };
}

/** The Page label at `offset`; a page break belongs to the page it ends. */
export const pageLabelAt = (pageStarts: readonly number[], offset: number): number =>
  pageStarts.findLastIndex((start) => start <= offset) + 1;

/**
 * The span of the PDF page that holds the character at `offset`, or that the page break there ends; of the
 * last page for an offset past the end, which a Handle can name once the Book text got shorter.
 */
export function pageSpanAt(text: string, offset: number): PageSpan {
  const at = Math.min(offset, text.length - 1);
  const end = text.indexOf("\f", at);
  return {
    // lastIndexOf reads a negative position as 0, so a page break at 0 would count as one before it
    start: at <= 0 ? 0 : text.lastIndexOf("\f", at - 1) + 1,
    end: end === -1 ? text.length : end,
  };
}

/**
 * The section path at `offset`: every span with `charStart <= offset < charEnd`, top level
 * first, ending at the deepest one. [] when no span holds the offset. Spans nest, so the spans
 * that hold an offset are exactly the deepest one's ancestor chain.
 */
export function sectionPathAt<T extends { charStart: number; charEnd: number; parent: number | null }>(
  sections: readonly T[],
  offset: number,
): T[] {
  let deepest = -1;
  for (let i = 0; i < sections.length; i++) {
    const sec = sections[i];
    if (!sec || sec.charStart > offset) break;
    if (offset < sec.charEnd) deepest = i;
  }
  const path: T[] = [];
  let cur: number | null = deepest < 0 ? null : deepest;
  while (cur !== null) {
    const sec = sections[cur];
    if (!sec) break; // unreachable: cur is a valid index
    path.unshift(sec);
    cur = sec.parent;
  }
  return path;
}
