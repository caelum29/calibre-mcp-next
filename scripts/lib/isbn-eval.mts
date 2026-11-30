// The ISBN eval (#236): the add path's ISBN scan run over every Book of one Library, each Book put in
// a bucket against its stored ISBN, compared as ISBN-13 (ADR-0033). The stored ISBN is not ground
// truth, so the buckets are for a human to review. Read ports only: the eval never writes to Calibre.
import type { ContentServer } from "../../src/app/ports/content-server.js";
import type { TextExtractor } from "../../src/app/ports/converters.js";
import type { ContentServerError } from "../../src/domain/content-server/content-server-error.js";
import type { ErrorCode } from "../../src/domain/kernel/error-codes.js";
import type { Result } from "../../src/domain/kernel/result.js";

/** What the eval reads through: the Content Server's reads and the text extractor, no write port. */
export interface IsbnEvalPorts {
  server: ContentServer;
  extractor: TextExtractor;
}

/** Which Library to read, and at most how many of its Books (a sample to time a run). */
export interface IsbnEvalRequest {
  libraryId: string;
  limit?: number | undefined;
  /** Called after each Book, for a progress line. */
  onProgress?: ((done: number, total: number) => void) | undefined;
}

/** Where a Book lands when its found ISBN is compared with its stored one. */
export type IsbnBucket = "agree" | "disagree" | "foundNoneStored" | "storedNoneFound" | "neither" | "noText";

/** One Book's outcome. */
export interface BookIsbnEval {
  id: number;
  title: string;
  bucket: IsbnBucket;
  /** The `isbn` identifier as Calibre stores it. */
  stored?: string | undefined;
  /** The ISBN the scan found, as the scan gives it. */
  found?: string | undefined;
  /** For `disagree`: 80 characters each side of the found ISBN as printed. */
  context?: string | undefined;
  /** For `noText`: why the Book gave no text. */
  error?: ErrorCode | undefined;
}

/** The whole run: every Book's outcome, in Calibre's order, and the count per bucket. */
export interface IsbnEval {
  libraryId: string;
  books: BookIsbnEval[];
  counts: Record<IsbnBucket, number>;
}

/** Run the add path's ISBN scan over the Books of one Library. */
export function evaluateIsbns(
  ports: IsbnEvalPorts,
  request: IsbnEvalRequest,
): Promise<Result<IsbnEval, ContentServerError>> {
  throw new Error(`not implemented: evaluateIsbns(${request.libraryId})`);
}

/** `out` made absolute against `cwd`, refused when it lies inside the repository (it holds Library titles). */
export function outPathOutside(out: string, where: { repoRoot: string; cwd: string }): Result<string, string> {
  throw new Error(`not implemented: outPathOutside(${out}, ${where.repoRoot})`);
}

/** The report file: every Book under its bucket. */
export function renderReport(run: IsbnEval): string {
  throw new Error(`not implemented: renderReport(${run.libraryId})`);
}

/** What stdout gets: one count per bucket, no titles. */
export function renderCounts(counts: Record<IsbnBucket, number>): string {
  throw new Error(`not implemented: renderCounts(${counts.agree})`);
}
