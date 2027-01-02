// The FigureInventorySource port: like BookTextSource a port over other ports, implemented in
// app/figure-inventory.ts and bound in CalibreCoreModule, so that the Slices that need Figures share it.
import type { BookFigures } from "../../domain/figures/book-figures.js";
import type { Result } from "../../domain/kernel/result.js";
import type { BookTextError, BookTextRequest } from "./book-text.js";

/** The Figures of the Format a request chose, and the Book text their offsets point into. */
export interface FormatFigures {
  /** Lower case. */
  format: string;
  /** Of the Book text the offsets are in. */
  textFingerprint: string;
  /** Undefined for a Format that has no inventory (Markdown, say). */
  inventory: BookFigures | undefined;
}

/** Which Figures to get: as for a Book text, and how long getting them from the file may take. */
export interface FigureInventoryRequest extends BookTextRequest {
  /** For an inventory that is not cached, the download included; omitted = the limit of each on its own. */
  figuresMs?: number | undefined;
}

/** The Figure inventory every Slice that names Figures shares. */
export interface FigureInventorySource {
  /**
   * The Figures of the Book text the same request gives. A PDF whose inventory could not be read says why, as an
   * error; its Book text still reads.
   */
  figures(request: FigureInventoryRequest): Promise<Result<FormatFigures, BookTextError>>;
}

/** DI token for {@link FigureInventorySource}. */
export const FIGURE_INVENTORY_SOURCE = Symbol("FigureInventorySource");
