// A Book merge (GLOSSARY; ADR-0043) as calibre_merge_books previews and runs it: the checks a call passes
// before anything is read, the plan of what moves, and the steps that apply it, the trash always last. Pure.
import type { BookSummaryRecord } from "../book/book.js";
import { charCount } from "../book/long-text.js";
import type { ContentServerError } from "../content-server/content-server-error.js";
import { bookFacts, type AnnotationCounts } from "../curation/book-facts.js";
import type { AnnotationsUnavailable, BookFacts, ChosenBook } from "../curation/duplicate-run.js";
import type { JsonValue } from "../kernel/json.js";
import { err, ok, type Result } from "../kernel/result.js";
import { pendingDiff, storedFieldsOf, type FieldDiff } from "./book-update.js";
import type { PreviewConfirmation } from "./confirmation-route.js";
import type { FieldChanges } from "./field-values.js";
import { mergeBuiltinMetadata, planFormatMoves, type FormatMove, type MergeInputBook } from "./merge-rules.js";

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

/** A write with no answer, or answered 5xx. */
export type WriteUnconfirmed = Extract<ContentServerError, { code: "write_unconfirmed" }>;

/** What a Book merge does. */
export interface MergePlan extends MergeCall {
  formats: FormatMove[];
  /** The Target Book's new Field values, under Calibre's names. */
  changes: FieldChanges;
  /** The Source Book whose cover the Target Book gets; null when it keeps its own or none has one. */
  coverFrom: number | null;
}

/** The plan of merging `sources` into `target`; `coverFrom` is the Source Book whose cover it takes. */
export function mergePlan(
  target: MergeInputBook,
  sources: readonly MergeInputBook[],
  coverFrom: number | null,
): MergePlan {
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

/** What every report of a Book merge names. */
interface MergeReportBase extends MergeCall {
  libraryId: string;
  /** The Target Book in Calibre's web UI, for the human to check. */
  link: string;
}

/** One Book of a merge's Preview, with its page in Calibre's web UI for the human to check. */
export interface PreviewedBook extends ChosenBook {
  link: string;
}

/** The facts of a merge's Books: the verdict, what they share, where they differ, each Source Book's Annotation count. */
interface MergeFacts extends BookFacts {
  books: PreviewedBook[];
}

/** What a Book merge would do: shown before anything changes, with the Confirmation that applies it. */
export interface MergePreview extends MergeReportBase, PreviewConfirmation {
  outcome: "preview";
  facts: MergeFacts;
  formats: FormatMove[];
  /** The Target Book's Fields that change; Comments as their lengths, since they are Book text. */
  fields: FieldDiff[];
  coverFrom: number | null;
  /** The Fields the Source Books have and the Target Book already holds, its cover among them: nothing to write. */
  alreadyThere: string[];
  /** Why the Source Books have no Annotation counts; absent when they have them. */
  annotationsUnavailable?: AnnotationsUnavailable;
}

/** A step the Library holds; `confirmedByReRead` when Calibre's answer was lost and one read showed it (ADR-0027). */
export type DoneStep = MergeStep & { confirmedByReRead?: true };

/** A Book merge that ran to its end: the Source Books are in Calibre's trash. */
export interface BooksMerged extends MergeReportBase {
  outcome: "merged";
  steps: DoneStep[];
}

/** The step a merge stopped at because Calibre refused it, or because what it copies could not be read. */
export interface FailedStep {
  step: MergeStep;
  error: ContentServerError;
}

/** The step a merge stopped at because no answer came and one read did not show it done (ADR-0027). */
export interface UnconfirmedStep {
  step: MergeStep;
  error: WriteUnconfirmed;
  /** The Source Books the read no longer found, when the step is their removal: those are in Calibre's trash. */
  gone: number[];
}

/** A Book merge that stopped part way: no step after the one it stopped at ran (ADR-0043). */
export type MergeStopped = MergeReportBase & {
  outcome: "stopped";
  /** The steps done before; may be empty when the first one is unconfirmed, since it may be written. */
  steps: DoneStep[];
  /** The steps after the one it stopped at. */
  notRun: MergeStep[];
} & ({ failed: FailedStep } | { unconfirmed: UnconfirmedStep });

/** The human said no to the Preview: nothing changed. */
export interface MergeDeclined extends MergeReportBase {
  outcome: "declined";
}

/** What one calibre_merge_books call did. */
export type MergeReport = MergePreview | BooksMerged | MergeStopped | MergeDeclined;

/** What the use-case read for a Preview besides the Books. */
interface PreviewReads {
  plan: MergePlan;
  /** The Source Books' Annotations, which go to the trash with them (#481). */
  annotations: AnnotationCounts;
  /** A Book's page in Calibre's web UI. */
  linkOf: (bookId: number) => string;
}

/** What the Preview shows of a merge, before the use-case names the Library and issues the Confirmation. */
export function mergePreviewOf(
  target: BookSummaryRecord,
  sources: readonly BookSummaryRecord[],
  { plan, annotations, linkOf }: PreviewReads,
): Pick<MergePreview, "facts" | "formats" | "fields" | "coverFrom" | "alreadyThere" | "annotationsUnavailable"> {
  const facts = bookFacts([target, ...sources]);
  const counts = "counts" in annotations ? annotations.counts : new Map<number, number>();
  return {
    facts: {
      ...facts,
      books: facts.books.map((book) => ({
        ...book,
        annotationCount: counts.get(book.id) ?? null,
        link: linkOf(book.id),
      })),
    },
    formats: plan.formats,
    fields: pendingDiff(storedFieldsOf(target), plan.changes, []).map(shownField),
    coverFrom: plan.coverFrom,
    alreadyThere: [],
    ...("unavailable" in annotations && { annotationsUnavailable: annotations.unavailable }),
  };
}

const lengthOf = (value: JsonValue): JsonValue => (typeof value === "string" ? charCount(value) : value);

/** A changed Field as the Preview shows it: Comments are Book text, so only their lengths. */
const shownField = ({ field, before, after }: FieldDiff): FieldDiff =>
  field === "comments" ? { field, before: lengthOf(before), after: lengthOf(after) } : { field, before, after };
