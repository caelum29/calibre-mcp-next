// What one run over an Index reports while it goes on and when it is over (ADR-0060). Books are named by their ids only.
import type { ExtractionError } from "../book-text/extraction-error.js";
import type { BookTextError } from "../book-text/failure-cause.js";
import type { ContentServerError } from "../content-server/content-server-error.js";
import type { IndexError } from "../index-file/index-error.js";
import type { LibraryNotFound } from "../library/library-choice.js";
import type { ModelError } from "../models/model-error.js";

/** Why one Book did not get into the Index. */
export type BookFailure = BookTextError | ModelError;

/** A Book the run could not index. */
export interface SkippedBook {
  bookId: number;
  error: BookFailure;
}

/** An indexed Book whose Figures could not be read, so that a search finds no Caption of it. */
export interface BookWithoutFigures {
  bookId: number;
  error: ExtractionError;
}

export type IndexRunEvent =
  /** The run knows its Books: of the `selected` ones it takes `waiting`. `hints` are about the expression. */
  | { kind: "started"; libraryId: string; selected: number; waiting: number; hints: string[] }
  /** `figuresUnread` is why the Book has no Figure markers, when its Figures could not be read. */
  | { kind: "indexed"; bookId: number; number: number; of: number; chunks: number; figuresUnread?: ExtractionError }
  | ({ kind: "skipped"; number: number; of: number } & SkippedBook);

/** Why a run ended with Books left. */
export type IndexRunStop = { code: "cancelled" } | { code: "time_up" } | IndexError;

/** What a run did. */
export interface IndexRun {
  libraryId: string;
  added: number;
  skipped: SkippedBook[];
  /** Of the added ones; left out when there is none. */
  withoutFigures?: BookWithoutFigures[];
  /** The Books it was to take and did not get to. */
  remaining: number;
  stopped?: IndexRunStop;
}

/** Why a run did not begin. */
export type IndexRunRefusal = ContentServerError | LibraryNotFound | ModelError | IndexError;
