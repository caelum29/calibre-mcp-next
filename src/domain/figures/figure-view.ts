// Which part of a PDF shows a Figure (ADR-0061): its one raster, else the crop of its page above the Caption, else the
// whole page. Pure: the caller reads the words of the page.
import type { Figure } from "./book-figures.js";
import type { BboxPage } from "./band.js";

/** What is drawn from a PDF: one raster as the file holds it, a full-width part of a page, or a page. */
export type FigureView =
  /** `image` is the number of the raster among the images `pdfimages` extracts from its page alone. */
  | { kind: "raster"; page: number; image: number }
  /** In PDF points from the top of the page, `width` the whole page's. */
  | { kind: "crop"; page: number; width: number; top: number; bottom: number }
  | { kind: "page"; page: number };

/** What shows `figure`: `words` are those of its page, `onPage` the Figures of that page. */
export function figureView(_figure: Figure, _words: BboxPage | undefined, _onPage: readonly Figure[]): FigureView {
  throw new Error("not implemented");
}
