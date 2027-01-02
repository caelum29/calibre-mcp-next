// Which part of a PDF shows a Figure (ADR-0061): its one raster, else the crop of its page above the Caption, else the
// whole page. Pure: the caller reads the words of the page.
import { computeBand, findAnchors, selectAnchor, type BboxPage } from "./band.js";
import type { Figure } from "./book-figures.js";

/** What is drawn from a PDF: one raster as the file holds it, a full-width part of a page, or a page. */
export type FigureView =
  /** `image` is the number of the raster among the images `pdfimages` extracts from its page alone. */
  | { kind: "raster"; page: number; image: number }
  /** In PDF points from the top of the page, `width` the whole page's. */
  | { kind: "crop"; page: number; width: number; top: number; bottom: number }
  | { kind: "page"; page: number };

/** The raster that shows `figure`; undefined for a vector drawing and for a raster that is only a fragment. */
export const rasterView = ({ page, raster }: Figure): FigureView | undefined =>
  raster && { kind: "raster", page, image: raster.image };

/**
 * The part of its page that shows a Figure without a raster: from the Caption before, or the top of the page, down to
 * its own. `words` are those of the page, `onPage` its Figures. The whole page when the Caption is not found among the
 * words, or stands too high to have its Figure above it.
 */
export function pageView(figure: Figure, words: BboxPage | undefined, onPage: readonly Figure[]): FigureView {
  const { page } = figure;
  const wholePage: FigureView = { kind: "page", page };
  const anchorOf = ({ label }: Figure) => (words ? selectAnchor(findAnchors(words, label)) : null);
  const anchor = anchorOf(figure);
  if (!words || !anchor) return wholePage;
  const others = onPage.filter(({ index }) => index !== figure.index).flatMap((other) => anchorOf(other) ?? []);
  const { top, bottom } = computeBand(words, anchor, others);
  if (top === 0 && bottom === words.height) return wholePage;
  return { kind: "crop", page, width: words.width, top, bottom };
}
