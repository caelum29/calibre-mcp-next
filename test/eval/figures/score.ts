// The four checks of a Golden figure (#853, Q3): found, Caption, crop and entries, and whether a verdict got
// worse or better.

import type { ExtractedFigure } from "./extraction.js";
import type { GoldenFigure, Verdict } from "./golden-set.js";

/** How a verdict differs from the one before. */
export type Change = "same" | "worse" | "better";

/** The verdict on `golden`, from every Figure the extraction returned for its Book file. */
export function scoreFigure(golden: GoldenFigure, extracted: readonly ExtractedFigure[]): Verdict {
  throw new Error(`not implemented: ${golden.n}, ${extracted.length}`);
}

/** Worse when any check is worse, whatever the others gained. */
export function compareVerdicts(before: Verdict, after: Verdict): Change {
  throw new Error(`not implemented: ${before.caption}, ${after.caption}`);
}
