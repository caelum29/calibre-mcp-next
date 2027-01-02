// The Figures a window of a Book text names (ADR-0061): those placed inside it, each with its Handle. Pure.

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
