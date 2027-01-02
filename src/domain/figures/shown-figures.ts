// The Figures and pages of calibre_get_figures: which ones a call names, what it gives of each, and why it gives no
// image. Each image has a name that both channels use, since a client may move the images of a result. Pure.
import type { PlaceSection } from "../outline/place.js";
import type { WireImage } from "./figure-image.js";
import type { FigureSource } from "./figure-handle.js";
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
  /** It could not be drawn; `detail` is the program's own error line. */
  | { code: "unread"; detail: string };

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

/** A Figure handle that names no Figure of this server's. */
export interface InvalidFigureHandle {
  code: "invalid_handle";
  /** `changed`: the Figure at its index is another one now, as in a replaced file. */
  reason: "unreadable" | "changed";
  handle: string;
}

/** Handles of more than one Library in a call, whose result names one. */
export interface HandlesOfTwoLibraries {
  code: "invalid_input";
  reason: "handles_of_two_libraries";
}
