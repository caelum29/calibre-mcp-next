// The Figures of one Format of a Book, as the cache keeps them and the other Slices get them: the inventory's
// captioned entries, each with its offset in the Book text. The Figure rules version stands beside them (ADR-0066).

import type { LayoutPage } from "./caption-layout.js";
import type { RasterImage } from "./inventory.js";

/**
 * The Figure rules version. Raise it when a file comes out with other Figures, Captions or offsets: the Caption
 * scan, the layout recovery, the pairing with rasters, or the placement in the Book text. A cached inventory of
 * another version is read again, and the Index repairs its Figures.
 */
export const FIGURE_RULES_VERSION = 1;

/** What the Figures of a PDF are made from, as poppler gives it. */
export interface FigureSources {
  /** The file's text with a `\f` after each page, not normalised. */
  pageText: string;
  /** Every raster image of the file. */
  rasters: RasterImage[];
  /** The geometry of the pages with a bare Figure label; undefined when there are none or it could not be read. */
  layout?: ReadonlyMap<number, LayoutPage> | undefined;
}

/** The raster image that is a Figure. */
interface FigureRaster {
  /** Its number, from 0, among the images `pdfimages` extracts from its page alone. */
  image: number;
  /** In pixels. */
  width: number;
  height: number;
}

/** One Figure of a Book. */
export interface Figure {
  /** The Figure index: its ordinal among all images of the Format, uncaptioned ones too. */
  index: number;
  /** 1-based PDF page of its Caption. */
  page: number;
  /** As printed (`3-2`). */
  label: string;
  /** Normalised as the Book text is; empty when the Book prints a label alone. */
  caption: string;
  /** Where it stands in the Book text; undefined when it has no place there. */
  offset?: number;
  /** Undefined for a vector drawing and for a raster that is only a fragment: a crop of the page shows those. */
  raster?: FigureRaster;
}

/** The Figure inventory of one Format. */
export interface BookFigures {
  /** The {@link FIGURE_RULES_VERSION} it was made under. */
  rulesVersion: number;
  /** In document order. */
  figures: Figure[];
  /** How many images have no Caption. */
  uncaptioned: number;
}
