// The interface an extraction of Figures is measured through, and its two kinds: one that reads the Book files,
// and one that repeats answers recorded before, which is how the Old server is scored here.

import type { z } from "zod";

import type { box, GoldenBook } from "./golden-set.js";

/** One captioned Figure an extraction returned; a PDF's has a page, an EPUB's a document and an image file. */
export type ExtractedFigure = { label: string; caption: string } & (
  | { page: number; /** Missing when the extraction places no crop. */ box?: z.infer<typeof box> | undefined }
  | { document: string; image: string }
);

/** A Book file of the golden set, its path resolved. */
export type BookFile = Pick<GoldenBook, "library" | "book" | "format"> & { path: string };

/** An extraction of Figures, as the runner asks it. */
export interface Extraction {
  /** Why it cannot read this Book file, or undefined when it can. */
  missing(file: BookFile): string | undefined;
  /** Every captioned Figure of the file. */
  figuresOf(file: BookFile): Promise<ExtractedFigure[]>;
}

/** An extraction that reads the Book files with `read`; undefined while no Figures code is connected. */
export function fromBookFiles(read: Extraction["figuresOf"] | undefined): Extraction {
  throw new Error(`not implemented: ${String(read)}`);
}

/** An extraction that repeats the answers recorded in the JSON files at `paths`. */
export function fromAnswers(paths: readonly string[]): Extraction {
  throw new Error(`not implemented: ${paths.join(", ")}`);
}
