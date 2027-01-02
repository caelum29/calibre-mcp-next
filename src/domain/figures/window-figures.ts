// The Figures a window of a Book text names (ADR-0061): those placed inside it, each with its Handle. Their Captions
// are Book text, so they go inside the window's Untrusted fence. Pure.
import type { UntrustedFence } from "../book-text/untrusted-fence.js";
import { cut, oneLine } from "../kernel/one-line.js";
import type { Figure } from "./book-figures.js";
import { figureHandle, type FigureSource } from "./figure-handle.js";
import { figuresInRange } from "./figure-list.js";

// A window alone can fill the result budget (ADR-0010), so its Figures add little to it; calibre_list_figures has all.
const WINDOW_FIGURES = 10;
const CAPTION_CHARS = 100;

/**
 * How long getting an inventory that is not cached may take for a window, the download included. A Book whose Figures
 * cannot be read is tried again at each window, so this is kept short.
 */
export const WINDOW_FIGURES_MS = 5000;

/** One Figure of a window. */
export interface WindowFigure {
  /** The Handle calibre_list_figures gives it. */
  handle: string;
  label: string;
  /** On one line, cut with `…` when it is long; empty when the Book prints a label alone. */
  caption: string;
}

/** The Figures placed in one window. */
export interface WindowFigures {
  listed: WindowFigure[];
  /** How many more are placed in the window than it lists. */
  unlisted: number;
}

/** A window of the Book text: from `start` up to `end`. */
export interface WindowSpan {
  start: number;
  end: number;
}

/** The Figures of `figures` placed in the window; undefined when there is none. */
export function windowFigures(
  source: FigureSource,
  figures: readonly Figure[],
  { start, end }: WindowSpan,
): WindowFigures | undefined {
  const { inRange } = figuresInRange(figures, { start, end });
  if (inRange.length === 0) return undefined;
  const listed = inRange.slice(0, WINDOW_FIGURES).map((figure) => ({
    handle: figureHandle(source, figure),
    label: figure.label,
    caption: cut(oneLine(figure.caption), CAPTION_CHARS),
  }));
  return { listed, unlisted: inRange.length - listed.length };
}

/** A window's Figures as lines of its text: each with its Handle, then how to get those it does not list. */
export function formatWindowFigures(
  { listed, unlisted }: WindowFigures,
  { start, end }: WindowSpan,
  fence: UntrustedFence,
): string[] {
  const lines = listed.map(({ handle, label, caption }) =>
    caption === ""
      ? `- Figure ${label}, printed without Caption text, handle ${handle}`
      : `- Figure ${label}, handle ${handle}:\n${fence.wrap(caption)}`,
  );
  const rest =
    unlisted === 0
      ? []
      : [
          `More Figures in this window, not listed: ${unlisted}. calibre_list_figures with start ${start} and end ${end} lists them all.`,
        ];
  return ["Figures in this window (calibre_get_figures shows one by its handle):", ...lines, ...rest];
}

/** The line of a window whose Figures could not be read: which call reads them. */
export function formatUnreadFigures({ start, end }: WindowSpan): string {
  return `The Figures of this window could not be read here. calibre_list_figures with start ${start} and end ${end} reads them or says why.`;
}
