// The journey cases of the query-accuracy eval (#855): what an agent must get hold of within a call
// budget. Kind `figure`: the Figure or page a calibre_get_figures result must hold.
import type { CaseTags } from "./case.mjs";

/** The Figure or page of one Book a case asks for: any of the labels or pages answers it. */
export interface ExpectedFigure {
  kind: "figure";
  book: number;
  /** Figure numbers as the Book prints them. */
  labels: string[];
  /** Pages of the PDF, shown whole. */
  pages: number[];
}

/** One journey request and what passes it. */
export interface JourneyCase {
  id: string;
  request: string;
  tags: CaseTags;
  expect: ExpectedFigure & { budget: number };
  /** The case file, relative to the repository. */
  file: string;
}
