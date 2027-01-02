// What the Server log keeps of a run over an Index (ADR-0020). Books are ids: no title and no expression.
import { causeOfFailure, type FailureCause } from "../book-text/failure-cause.js";
import type { BookFailure, IndexRun, IndexRunStop, SkippedBook } from "./index-run.js";

export interface IndexRunStarted {
  libraryId: string;
  /** How many Books it takes, of how many selected. */
  books: number;
  selected: number;
  /** Whether it makes Books again that the Index holds. */
  again: boolean;
}

export interface IndexRunEnded {
  libraryId: string;
  added: number;
  skipped: number;
  /** How many were added without their Figures, when some were. */
  withoutFigures?: number;
  remaining: number;
  durationMs: number;
  /** The code of what ended it early. */
  stopped?: IndexRunStop["code"];
}

export interface IndexBookFailed {
  libraryId: string;
  bookId: number;
  errorCode: BookFailure["code"];
  cause: FailureCause;
}

export function indexRunEnded(
  { skipped, withoutFigures, stopped, ...run }: IndexRun,
  durationMs: number,
): IndexRunEnded {
  return {
    ...run,
    skipped: skipped.length,
    durationMs,
    ...(withoutFigures && { withoutFigures: withoutFigures.length }),
    ...(stopped && { stopped: stopped.code }),
  };
}

export function indexBookFailed(libraryId: string, { bookId, error }: SkippedBook): IndexBookFailed {
  // a model that loaded and failed on one Book: the model or the Book, and nothing tells which
  const cause = error.code === "models_missing" || error.code === "models_unusable" ? "unclear" : causeOfFailure(error);
  return { libraryId, bookId, errorCode: error.code, cause };
}
