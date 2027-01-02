// The Place of an offset (GLOSSARY, ADR-0059): which section of the Outline holds it and, in a PDF, on
// which page it stands. The one code that answers this, from one plain value built once per Book text.
import type { OutlineSection } from "./book-outline.js";
import type { OutlineSources } from "./outline-sources.js";

/** What the Place of any offset of one Book text is answered from: data only, so it can be stored as JSON. */
export interface BookPlaces {
  sections: OutlineSection[];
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
}

/** Where one page's text lies in a PDF's Book text: `[start, end)`, the page break after it left out. */
export interface PageSpan {
  start: number;
  end: number;
}

export function bookPlaces(_text: PlacedText): BookPlaces {
  throw new Error("not implemented");
}

export function placeAt(_places: BookPlaces, _offset: number): Place {
  throw new Error("not implemented");
}

export function pageSpanAt(_text: string, _offset: number): PageSpan {
  throw new Error("not implemented");
}
