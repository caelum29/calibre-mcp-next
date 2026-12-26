// A Book merge (GLOSSARY; ADR-0043) as calibre_merge_books previews and runs it: the checks a call passes
// before anything is read, the plan of what moves, and the steps that apply it, the trash always last. Pure.
import { err, ok, type Result } from "../kernel/result.js";
import type { FieldChanges } from "./field-values.js";
import { mergeBuiltinMetadata, planFormatMoves, type FormatMove, type MergedBook } from "./merge-rules.js";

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
export function mergeCallOf(targetId: number, asked: readonly number[]): Result<MergeCall, MergeInvalid> {
  const sourceIds = [...new Set(asked)];
  if (sourceIds.length === 0) return err({ code: "invalid_input", reason: "no_sources" });
  if (sourceIds.includes(targetId)) return err({ code: "invalid_input", reason: "target_in_sources", targetId });
  if (sourceIds.length > MAX_SOURCE_BOOKS) {
    return err({ code: "invalid_input", reason: "too_many_sources", count: sourceIds.length, max: MAX_SOURCE_BOOKS });
  }
  return ok({ targetId, sourceIds });
}

/** What a Book merge does. */
export interface MergePlan extends MergeCall {
  formats: FormatMove[];
  /** The Target Book's new Field values, under Calibre's names. */
  changes: FieldChanges;
  /** The Source Book whose cover the Target Book gets; null when it keeps its own or none has one. */
  coverFrom: number | null;
}

/** The plan of merging `sources` into `target`; `coverFrom` is the Source Book whose cover it takes. */
export function mergePlan(target: MergedBook, sources: readonly MergedBook[], coverFrom: number | null): MergePlan {
  return {
    targetId: target.id,
    sourceIds: sources.map((source) => source.id),
    formats: planFormatMoves(target, sources),
    changes: mergeBuiltinMetadata(target, sources),
    coverFrom,
  };
}

/** One write of a Book merge. */
export type MergeStep =
  | { step: "format"; format: string; sourceId: number }
  | { step: "fields"; changes: FieldChanges; coverFrom: number | null }
  | { step: "trash"; bookIds: number[] };

/** The writes of a plan in order: each Format, the Fields with the cover in one write, the trash last. */
export function mergeSteps({ sourceIds, formats, changes, coverFrom }: MergePlan): MergeStep[] {
  const added = formats.filter(({ action }) => action === "moves");
  const writesFields = Object.keys(changes).length > 0 || coverFrom !== null;
  return [
    ...added.map(({ format, sourceId }): MergeStep => ({ step: "format", format, sourceId })),
    ...(writesFields ? [{ step: "fields", changes, coverFrom } satisfies MergeStep] : []),
    // Last, so a Source Book is never trashed before what it has is on the Target Book (ADR-0043)
    { step: "trash", bookIds: sourceIds },
  ];
}
