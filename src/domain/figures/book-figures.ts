// The Figures of one Format of a Book, as the cache keeps them and the other Slices get them: the inventory's
// captioned entries, each with its offset in the Book text. The Figure rules version stands beside them (ADR-0066).

import { keepsPageBreaks, type ConverterLabel } from "../book-text/converter-label.js";
import { characterClean } from "../book-text/normalise.js";
import { pastPageBreaks } from "../book-text/page-offsets.js";
import type { LayoutPage } from "./caption-layout.js";
import { buildInventory, type FigureEntry, type RasterImage } from "./inventory.js";
import { placeFigures } from "./markers.js";

/**
 * The Figure rules version. Raise it when a file comes out with other Figures, Captions or offsets: the Caption
 * scan, the layout recovery, the pairing with rasters, or the placement in the Book text; and when a Figure marker
 * has another wording or place. A cached inventory of another version is read again, and the Index repairs its Figures.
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
  /** Normalised as the Book text is, `…` at the end of one that was cut; empty when the Book prints a label alone. */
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

/** Which Formats have a Figure inventory (lower case). */
export const carriesFigures = (format: string): boolean => format === "pdf";

/**
 * The Format a text is searched for Captions as. Without page breaks a Figure whose Caption the text does not show has
 * no place in it, also in the text of a PDF.
 */
export const placingFormat = (converter: ConverterLabel): string => (keepsPageBreaks(converter) ? "pdf" : "markdown");

/** The Figures `sources` give, placed in the Book text that `converter` made of the same file. */
export function bookFigures(text: string, converter: ConverterLabel, sources: FigureSources): BookFigures {
  const { entries, counts } = buildInventory(sources.pageText, sources.rasters, sources.layout);
  const placements = placeFigures(text, entries, placingFormat(converter));
  const places = new Map(placements.map(({ entry, at }) => [entry.index, pastPageBreaks(text, at)]));
  const firstImages = firstImageOfPages(sources.rasters);
  const figures = entries.flatMap((entry) => {
    if (!entry.captioned) return [];
    const { index, page, label = "", caption = "" } = entry;
    const offset = places.get(index);
    const raster = rasterOf(entry, firstImages.get(page) ?? 0);
    return [
      {
        index,
        page,
        label,
        caption: cleanCaption(caption),
        ...(offset === undefined ? null : { offset }),
        ...(raster === undefined ? null : { raster }),
      },
    ];
  });
  return { rulesVersion: FIGURE_RULES_VERSION, figures, uncaptioned: counts.uncaptioned };
}

/**
 * The Caption in the Book text's characters, which have no `…`: that mark is put back, so that a cut Caption can be
 * told from one the Book ends with dots. A `…` the Book itself prints at the end reads as a cut.
 */
function cleanCaption(caption: string): string {
  return caption.endsWith("…") ? `${characterClean(caption.slice(0, -1))}…` : characterClean(caption);
}

/** The number of each page's first image; transparency masks are numbered too. */
function firstImageOfPages(rasters: readonly RasterImage[]): Map<number, number> {
  const first = new Map<number, number>();
  for (const { page, num } of rasters) first.set(page, Math.min(num, first.get(page) ?? num));
  return first;
}

function rasterOf(entry: FigureEntry, firstOnPage: number): FigureRaster | undefined {
  const { source, width, height, pdfImageNum } = entry;
  if (source !== "raster" || width === undefined || height === undefined || pdfImageNum === undefined) return undefined;
  return { image: pdfImageNum - firstOnPage, width, height };
}
