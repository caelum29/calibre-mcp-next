// A Book merge (GLOSSARY; ADR-0043) as calibre_merge_books previews and runs it: the checks a call passes
// before anything is read, the plan of what moves, and the steps that apply it, the trash always last. Pure.
import type { FormatSize } from "../book/book-files.js";
import type { BookSummaryRecord } from "../book/book.js";
import type { Result } from "../kernel/result.js";
import type { FieldChanges } from "./field-values.js";
import type { FormatMove, MergedBook } from "./merge-rules.js";

/** The most Source Books of one call: a human reads the whole Preview of one merge (ADR-0043). */
export const MAX_SOURCE_BOOKS = 10;

/** The Books a call names. */
export interface MergeCall {
  targetId: number;
  /** In the order the merge reads them: the first Source Book that has a value gives it. */
  sourceIds: number[];
}

/** Why a call is refused before anything is read. */
export type MergeInvalid =
  | { code: "invalid_input"; reason: "no_sources" }
  | { code: "invalid_input"; reason: "too_many_sources"; count: number; max: number }
  | { code: "invalid_input"; reason: "target_in_sources"; targetId: number };

/** The call with each Source Book once, or why it names no Book merge. */
export function mergeCallOf(targetId: number, _sourceIds: readonly number[]): Result<MergeCall, MergeInvalid> {
  throw new Error(`mergeCallOf: not implemented for Book ${targetId}`);
}

/** A Source Book's Format in the plan, with its file size in bytes when Calibre gives one. */
export type PlannedFormat = FormatMove & Partial<Pick<FormatSize, "size">>;

/** What a Book merge does. */
export interface MergePlan extends MergeCall {
  formats: PlannedFormat[];
  /** The Target Book's new Field values, under Calibre's names. */
  changes: FieldChanges;
  /** The Source Book whose cover the Target Book gets; null when it keeps its own or none has one. */
  coverFrom: number | null;
}

/** The plan of merging `sources` into `target`; `coverFrom` is the Source Book whose cover it takes. */
export function mergePlan(
  target: MergedBook & Pick<BookSummaryRecord, "formatSizes">,
  _sources: readonly (MergedBook & Pick<BookSummaryRecord, "formatSizes">)[],
  _coverFrom: number | null,
): MergePlan {
  throw new Error(`mergePlan: not implemented for Book ${target.id}`);
}

/** One write of a Book merge. */
export type MergeStep =
  | { step: "format"; format: string; sourceId: number }
  | { step: "fields"; changes: FieldChanges; coverFrom: number | null }
  | { step: "trash"; bookIds: number[] };

/** The writes of a plan in order: each Format, the Fields with the cover in one write, the trash last. */
export function mergeSteps({ targetId }: MergePlan): MergeStep[] {
  throw new Error(`mergeSteps: not implemented for Book ${targetId}`);
}
