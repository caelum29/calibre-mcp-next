// The text the Index sees: a Book text with a Figure marker above each Figure (ADR-0061), and the way back from a
// position in it to the clean Book text, whose offsets every tool hands out.
import type { ConverterLabel } from "../book-text/converter-label.js";
import type { Figure } from "../figures/book-figures.js";

/** What places the marker of a Figure. */
export type MarkedFigure = Pick<Figure, "index" | "page" | "label" | "caption">;

/** A clean Book text and the Figures of the same file. */
export interface TextWithFigures {
  text: string;
  /** What made the text: without page breaks a Figure whose Caption the text does not show gets no marker. */
  converter: ConverterLabel;
  figures: readonly MarkedFigure[];
}

/** A Book text with its Figure markers. */
export interface MarkedBookText {
  text: string;
  /** The position in the clean Book text; for one inside a marker, where the marker stands. */
  toClean: (position: number) => number;
}

/** `text` with a marker above each Figure that has a place in it. */
export function markFigures(_book: TextWithFigures): MarkedBookText {
  throw new Error("not implemented");
}
