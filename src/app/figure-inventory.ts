// Use-case: the Figure inventory of one Format (ADR-0058), shared by every Slice that names Figures. It implements
// the FigureInventorySource port. Domain + ports only.
import type { BookTextSource } from "./ports/book-text.js";
import type { ContentServer } from "./ports/content-server.js";
import type { FigureSourceReader } from "./ports/converters.js";
import type { FigureInventorySource } from "./ports/figure-inventory.js";
import type { TextCache } from "./ports/storage.js";

/** The ports the Figure inventory use-case composes. */
export interface FigureInventoryPorts {
  texts: BookTextSource;
  server: Pick<ContentServer, "formatFile">;
  figures: FigureSourceReader;
  cache: TextCache;
}

/** A {@link FigureInventorySource} over the given ports. */
export function createFigureInventorySource(ports: FigureInventoryPorts): FigureInventorySource {
  return {
    figures: () => Promise.reject(new Error(`not implemented over ${Object.keys(ports).join(", ")}`)),
  };
}
