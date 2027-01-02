// The Figures and pages of calibre_get_figures: which ones a call names, what it gives of each, and why it gives no
// image. Each image has a name that both channels use, since a client may move the images of a result. Pure.
import type { ExtractionError } from "../book-text/extraction-error.js";
import type { BookPlaces, PlaceSection } from "../outline/place.js";
import type { Figure } from "./book-figures.js";
import type { WireImage } from "./figure-image.js";
import { figureHandle, type FigureSource } from "./figure-handle.js";
import { placeOfFigure } from "./figure-list.js";
import type { FigureView } from "./figure-view.js";

/** The Figures or pages a call names, in one of its three ways. */
export type NamedFigures =
  | { by: "handles"; handles: readonly string[] }
  | { by: "labels"; id: number | string; labels: readonly string[] }
  | { by: "pages"; id: number | string; pages: readonly number[] };

/** One image of the result. */
export interface ShownFigure extends Omit<FigureSource, "libraryId"> {
  /** Tells it from the other images; also says what of the PDF it shows. */
  name: string;
  /** Null for a page, which no Figure handle names. */
  handle: string | null;
  label: string | null;
  /** Whole; empty when the Book prints a label alone. Null for a page. */
  caption: string | null;
  section: PlaceSection | null;
  pageLabel: number;
  view: FigureView["kind"];
  image: WireImage;
}

/** Why a Figure or a page that was found has no image in the result. */
export type SkipReason =
  /** A label that more Figures carry than a call returns. */
  | { code: "over_limit" }
  /** `alone`: it is the first image of the result, so that a call for it alone ends the same way. */
  | { code: "too_large"; alone: boolean }
  /** It could not be drawn; `detail` is the program's own error line. `retryable`: another call may draw it. */
  | { code: "unread"; detail: string; retryable: boolean };

/** A Figure or a page without its image. */
export interface SkippedFigure {
  name: string;
  handle: string | null;
  reason: SkipReason;
}

export interface ShownFigures {
  libraryId: string;
  figures: ShownFigure[];
  /** The labels and the page numbers that match nothing, as the call gave them. */
  notFound: string[];
  /** The first {@link SKIPPED_SHOWN} of them. */
  skipped: SkippedFigure[];
  /** How many there are in all. */
  skippedCount: number;
}

/** How many skipped Figures a result names: the label "1" can stand in every article of a magazine. */
export const SKIPPED_SHOWN = 10;

/** A Figure or a page to show, before it is drawn. */
export interface WantedImage {
  /** What the result says of it, its name and its image apart. */
  facts: Omit<ShownFigure, "name" | "view" | "image">;
  /** The PDF page it is on. */
  page: number;
  /** Undefined for a page as it is printed. */
  figure: Figure | undefined;
}

/** A page of the PDF as it is printed. */
export const wantedPage = ({ bookId, format }: FigureSource, page: number): WantedImage => ({
  facts: { bookId, format, handle: null, label: null, caption: null, section: null, pageLabel: page },
  page,
  figure: undefined,
});

/** A Figure with its Place; `places` is undefined when its offset cannot be looked up. */
export function wantedFigure(source: FigureSource, figure: Figure, places: BookPlaces | undefined): WantedImage {
  const { bookId, format } = source;
  const { label, caption, page } = figure;
  const handle = figureHandle(source, figure);
  return { facts: { bookId, format, handle, label, caption, ...placeOfFigure(figure, places) }, page, figure };
}

const ON_PAGE: Record<FigureView["kind"], string> = { raster: "", crop: "cut from ", page: "whole " };

/** The name of an image, which also says what of its page it shows; without `view`, of one that was not drawn. */
function nameOf({ facts: { bookId, label }, page }: WantedImage, view: FigureView["kind"] = "raster"): string {
  if (label === null) return `PDF page ${page}, Book ${bookId}`;
  return `Figure ${label}, Book ${bookId}, ${ON_PAGE[view]}PDF page ${page}`;
}

/** What one result has so far. */
export type Collected = Pick<ShownFigures, "figures" | "skipped" | "skippedCount">;

/** Adds the image of `wanted`, under a name no image before it has. */
export function addShown(
  { figures }: Collected,
  wanted: WantedImage,
  drawn: Pick<ShownFigure, "view" | "image">,
): void {
  const base = nameOf(wanted, drawn.view);
  const sameName = figures.filter(({ name }) => name === base || name.startsWith(`${base} (`)).length;
  figures.push({ ...wanted.facts, ...drawn, name: sameName === 0 ? base : `${base} (${sameName + 1})` });
}

/** Counts `wanted` as skipped, and names it while there are few. */
export function addSkipped(collected: Collected, wanted: WantedImage, reason: SkipReason): void {
  collected.skippedCount++;
  if (collected.skipped.length >= SKIPPED_SHOWN) return;
  collected.skipped.push({ name: nameOf(wanted), handle: wanted.facts.handle, reason });
}

/** Why a program did not draw an image, in a few words. */
export function failureDetail(error: ExtractionError): string {
  if ("detail" in error) return error.detail;
  return error.code === "conversion_timeout" ? `it took longer than ${error.seconds} s` : error.code;
}
