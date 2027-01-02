// Builds the Figure inventory of a PDF: pairs the raster images `pdfimages -list` prints with the Captions of the
// converter's raw text, per page, in order. Ported from the Old server's src/domain/figures/inventory.ts.

import { type LayoutPage, recoverLabelOnlyCaptions } from "./caption-layout.js";
import { type Caption, scanCaptions, splitPages } from "./captions.js";

/** A raster image object as reported by `pdfimages -list`. */
export interface RasterImage {
  /** 1-based page the object is drawn on. */
  page: number;
  /** The `num` column: the object's number in the whole file. */
  num: number;
  width: number;
  height: number;
  /** Row type: only `image` rows count; `smask` and `stencil` are transparency plumbing. */
  type: string;
  /** Effective resolution as drawn on the page; with width and height it gives the printed size. */
  xPpi?: number;
  yPpi?: number;
}

/** One image of a Format, in document order: a Figure when a Caption anchors it. */
export interface FigureEntry {
  /** Its ordinal among all images of the Format, captioned or not: the Figure index. */
  index: number;
  /** 1-based page. */
  page: number;
  captioned: boolean;
  /** Figure label and Caption text when captioned. */
  label?: string;
  caption?: string;
  /** What shows it: its raster, or a render of its page. */
  source: "raster" | "page-render";
  /** Raster geometry; absent for a page render. */
  width?: number;
  height?: number;
  /** The raster's number; a Caption whose raster is only a fragment keeps the number of the one it used up. */
  pdfImageNum?: number;
}

export interface FigureInventory {
  /** All entries in document order, one index space (captioned and uncaptioned). */
  entries: FigureEntry[];
  pageCount: number;
  /** A scanned book: page images with no Caption and next to no text. */
  scanned: boolean;
  counts: { figures: number; uncaptioned: number; pageRender: number };
}

/** Parse `pdfimages -list` output. Tolerates the two header lines and blank lines. */
export function parsePdfImagesList(output: string): RasterImage[] {
  const rasters: RasterImage[] = [];
  for (const line of output.split("\n")) {
    const cols = line.trim().split(/\s+/);
    // page num type width height color comp bpc enc interp object …
    if (cols.length < 5) continue;
    const [page, num, type, width, height] = cols;
    if (!page || !num || !/^\d+$/.test(page) || !/^\d+$/.test(num)) continue; // header/noise
    // counted from the end: inline images print `[inline]` where others print `<obj> <gen>`
    const xPpi = Number(cols.at(-4));
    const yPpi = Number(cols.at(-3));
    rasters.push({
      page: Number(page),
      num: Number(num),
      type: type ?? "",
      width: Number(width),
      height: Number(height),
      ...(xPpi > 0 && yPpi > 0 ? { xPpi, yPpi } : null),
    });
  }
  return rasters;
}

/**
 * Build the inventory: per page, pair Captions with raster `image` objects in order. Leftover rasters of a page
 * become uncaptioned entries; leftover Captions become page renders, as pdfimages cannot see a vector drawing.
 * `layout` (`pdftotext -bbox-layout`, pages with a bare label only) recovers Caption text the line scan missed.
 */
export function buildInventory(
  extractedText: string,
  rasters: RasterImage[],
  layout?: ReadonlyMap<number, LayoutPage>,
): FigureInventory {
  const pages = splitPages(extractedText);
  const scanned = scanCaptions(extractedText);
  const captions = layout ? recoverLabelOnlyCaptions(scanned, layout) : scanned;
  const images = rasters.filter((r) => r.type === "image");

  const byPageCaptions = groupBy(captions, (c) => c.page);
  const byPageImages = groupBy(images, (r) => r.page);
  const pagesWithContent = [...new Set([...byPageCaptions.keys(), ...byPageImages.keys()])].sort((a, b) => a - b);

  const entries = pagesWithContent
    .flatMap((page) => pageEntries(byPageCaptions.get(page) ?? [], byPageImages.get(page) ?? []))
    .map((entry, index) => ({ index, ...entry }));

  const figures = entries.filter((e) => e.captioned);
  return {
    entries,
    pageCount: pages.length,
    scanned: detectScanned(pages, captions, images),
    counts: {
      figures: figures.length,
      uncaptioned: entries.length - figures.length,
      pageRender: figures.filter((e) => e.source === "page-render").length,
    },
  };
}

type PageEntry = Omit<FigureEntry, "index">;

/** The entries of one page: Captions with their rasters, then what either has left over. */
function pageEntries(caps: readonly Caption[], imgs: readonly RasterImage[]): PageEntry[] {
  // magazines build one figure from dozens of tiles: any single raster is a fragment (calibre-mcp #422)
  const composite = imgs.length > 1 && imgs.length >= COMPOSITE_RATIO * caps.length;
  return [
    ...caps.map((cap, i) => captionedEntry(cap, imgs[i], composite)),
    // decorations, covers, chapter openers: a raster with no Caption
    ...imgs.slice(caps.length).map((r) => ({
      page: r.page,
      captioned: false,
      source: "raster" as const,
      width: r.width,
      height: r.height,
      pdfImageNum: r.num,
    })),
  ];
}

/**
 * Printed area below which a raster is page furniture, not a figure: colour bars, tiles, icons and section banners
 * sit under 1 in², and real figures above it, narrow screenshot strips (5.5×0.64 in) included. A rare small figure
 * loses little: its page render still shows it.
 */
const MIN_FIGURE_AREA_IN2 = 1;
/** Rasters per Caption at which a page is a composite figure (panels, markers, backgrounds). */
const COMPOSITE_RATIO = 3;

/** True when the raster prints too small to be the captioned figure; an unknown resolution keeps it. */
function tooSmallForFigure(img: RasterImage): boolean {
  if (!img.xPpi || !img.yPpi) return false;
  return (img.width / img.xPpi) * (img.height / img.yPpi) < MIN_FIGURE_AREA_IN2;
}

/** A Caption with the raster it pairs with: shown by that raster, or by its page when it has none or a fragment. */
function captionedEntry(cap: Caption, img: RasterImage | undefined, composite: boolean): PageEntry {
  const figure = { page: cap.page, captioned: true, label: cap.label, caption: cap.text };
  if (!img) return { ...figure, source: "page-render" };
  if (composite || tooSmallForFigure(img)) return { ...figure, source: "page-render", pdfImageNum: img.num };
  return { ...figure, source: "raster", width: img.width, height: img.height, pdfImageNum: img.num };
}

/** A scanned book without OCR: no Captions anywhere, an image on most pages, and almost no extractable text. */
export function detectScanned(pages: string[], captions: Caption[], images: RasterImage[]): boolean {
  if (captions.length > 0 || pages.length === 0) return false;
  const pagesWithImage = new Set(images.map((r) => r.page)).size;
  const avgChars = pages.reduce((sum, p) => sum + p.trim().length, 0) / pages.length;
  return pagesWithImage >= pages.length * 0.5 && avgChars < 200;
}

function groupBy<T>(items: readonly T[], key: (item: T) => number): Map<number, T[]> {
  const map = new Map<number, T[]>();
  for (const item of items) {
    const bucket = map.get(key(item));
    if (bucket) bucket.push(item);
    else map.set(key(item), [item]);
  }
  return map;
}
