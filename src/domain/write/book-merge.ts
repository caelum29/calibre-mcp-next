// A Book merge (GLOSSARY; ADR-0043) as calibre_merge_books previews and runs it: the checks a call passes
// before anything is read, the plan of what moves, and the steps that apply it, the trash always last. Pure.
import type { BookSummaryRecord, CustomField } from "../book/book.js";
import { charCount } from "../book/long-text.js";
import type { ConversionAborted } from "../book-text/extraction-error.js";
import type { ContentServerError } from "../content-server/content-server-error.js";
import { bookFacts, type AnnotationCounts } from "../curation/book-facts.js";
import type { AnnotationsUnavailable, BookFacts, ChosenBook } from "../curation/duplicate-run.js";
import type { JsonValue } from "../kernel/json.js";
import { err, ok, type Result } from "../kernel/result.js";
import { changesHeld, dateColumnsOf, pendingDiff, storedFieldsOf, type FieldDiff } from "./book-update.js";
import type { PreviewConfirmation } from "./confirmation-route.js";
import type { FieldChanges, StoredFields } from "./field-values.js";
import type { DataFileMove } from "./merge-data-files.js";
import {
  columnValue,
  isAddedTo,
  mergeBuiltinMetadata,
  mergeCustomMetadata,
  planFormatMoves,
  type FormatMove,
  type MergeInputBook,
} from "./merge-rules.js";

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

/** Why a step of a merge failed: a copied Format is a download, whose type allows for a cancel a merge never sends. */
export type StepError = ContentServerError | ConversionAborted;

/** The failures of a write that may still be stored. */
export type MayBeWritten = Extract<ContentServerError, { code: "write_unconfirmed" | "bad_response" }>;

/** What a Book merge does. */
export interface MergePlan extends MergeCall {
  formats: FormatMove[];
  /** The Target Book's new Field values, under Calibre's names. */
  changes: FieldChanges;
  /** The Source Book whose cover the Target Book gets; null when it keeps its own or none has one. */
  coverFrom: number | null;
  /** The Target Book has a cover of its own, or from a merge that stopped. */
  hasCover?: true;
  dataFiles: DataFileMove[];
  /** Calibre does not list Data files, so any the Source Books have go to the trash with them. */
  dataFilesUnread?: true;
}

/** The Fields `sources` change on `target`, custom columns after the built-in ones. */
const fieldChangesOf = (target: MergeInputBook, sources: readonly MergeInputBook[]): FieldChanges => ({
  ...mergeBuiltinMetadata(target, sources),
  ...mergeCustomMetadata(
    target.customFields,
    sources.map((source) => source.customFields),
  ),
});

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
    changes: fieldChangesOf(target, sources),
    coverFrom,
    dataFiles: [],
  };
}

/** One write of a Book merge. */
export type MergeStep =
  | { step: "format"; format: string; sourceId: number }
  | { step: "fields"; changes: FieldChanges; coverFrom: number | null }
  /** `as` is its name on the Target Book, `size` its size in bytes. */
  | { step: "data_file"; name: string; sourceId: number; as: string; size: number }
  | { step: "trash"; bookIds: number[] };

/** The writes of a plan in order: each Format, the Fields with the cover in one write, each Data file, the trash last. */
export function mergeSteps({ sourceIds, formats, changes, coverFrom, dataFiles }: MergePlan): MergeStep[] {
  const added = formats.filter(({ action }) => action === "moves");
  const files = dataFiles.filter(({ action }) => action === "moves");
  const writesFields = Object.keys(changes).length > 0 || coverFrom !== null;
  return [
    ...added.map(({ format, sourceId }): MergeStep => ({ step: "format", format, sourceId })),
    ...(writesFields ? [{ step: "fields", changes, coverFrom } satisfies MergeStep] : []),
    ...files.map(({ name, sourceId, as, size }): MergeStep => ({ step: "data_file", name, sourceId, as, size })),
    // Last, so a Source Book is never trashed before what it has is on the Target Book (ADR-0043)
    { step: "trash", bookIds: sourceIds },
  ];
}

/**
 * The Fields in the order they are sent. Calibre stores them one by one, so a write cut off between a series and its
 * index would leave the series at 1, which a re-run reads as the Target Book's own. An index stored without a series
 * shows nowhere, and the series that comes after keeps it (docs/research/write-path.md, section 9).
 */
export function sendOrder({ series_index: index, ...others }: FieldChanges): FieldChanges {
  return index === undefined ? others : { series_index: index, ...others };
}

/** A write that may be stored: no answer or a 5xx, or a 2xx this server cannot read, which is a Committed write. */
export function mayBeWritten(error: StepError): error is MayBeWritten {
  return error.code === "write_unconfirmed" || (error.code === "bad_response" && error.status < 300);
}

/**
 * Whether the Target Book, read after a write that may be stored, holds what `step` sent (ADR-0027). A cover sent with
 * Fields needs no look of its own: Calibre's set-fields stores the cover before the first Field (docs/research/write-path.md,
 * section 8). A cover sent alone is never held here, since no Book read says whether there is one.
 */
export function holdsStep(target: BookSummaryRecord, step: Extract<MergeStep, { step: "format" | "fields" }>): boolean {
  return step.step === "format"
    ? (target.formats ?? []).includes(step.format)
    : Object.keys(step.changes).length > 0 && holdsFields(target, step.changes);
}

/** The Target Book's Fields as stored, a custom column's in the form a merge writes it. */
const storedOf = (target: BookSummaryRecord): StoredFields => ({
  ...storedFieldsOf(target),
  ...Object.fromEntries(target.customFields.map((column) => [column.key, columnValue(column)])),
});

const holdsFields = (target: BookSummaryRecord, changes: FieldChanges): boolean =>
  changesHeld(storedOf(target), changes, dateColumnsOf(target.customFields));

/**
 * Whether set-fields' answer lacks a Fixed set value of `changes`: Calibre answers 200 and stores nothing for a value
 * the column no longer allows, and the Source Book that has it must not go to the trash.
 */
export const leavesOutFixedValue = (columns: readonly CustomField[], changes: FieldChanges, stored: StoredFields) =>
  columns.some(({ key, datatype }) => datatype === "enumeration" && key in changes && stored[key] !== changes[key]);

/** A Book of the Library of `target` with no value in any Field a merge writes: a Source Book gives it all it has. */
const emptyBookLike = ({ customFields }: BookSummaryRecord): MergeInputBook => ({
  id: 0,
  title: "",
  authors: [],
  tags: [],
  identifiers: {},
  rating: 0,
  customFields: customFields.map((column) => ({ ...column, value: null })),
});

/** The Fields a Preview names whole as already there, identifiers apart; title and authors stand on each Book's own line. */
const SHOWN_IF_THERE = ["publisher", "rating", "pubdate", "series", "tags", "comments"];

/** The Source Books' identifiers the Target Book holds; their types are named when it lacks or differs in another. */
function identifiersHeld(target: BookSummaryRecord, given: readonly FieldChanges[]): string[] {
  const asked = given.flatMap((values) => Object.entries(values["identifiers"] ?? {}));
  const held = asked.filter(([type, id]) => target.identifiers[type] === id);
  if (held.length === 0) return [];
  const types = [...new Set(held.map(([type]) => type))];
  return [held.length === asked.length ? "identifiers" : `identifiers ${types.join(", ")}`];
}

/** Whether the Target Book holds what a Source Book gives a Field the merge does not change. */
function holdsGiven(target: BookSummaryRecord, given: FieldChanges, field: string): boolean {
  const value = given[field];
  if (value === undefined) return false;
  // had the Target Book lacked a part of one of these, the merge would change it
  const addedTo = target.customFields.filter(isAddedTo).map(({ key }) => key);
  if (["tags", "comments", ...addedTo].includes(field)) return true;
  const wanted =
    field === "series" ? { series: value, series_index: given["series_index"] ?? null } : { [field]: value };
  return holdsFields(target, wanted);
}

/** What the Target Book already holds of the Source Books' Fields, as after a merge that stopped, and its cover. */
function alreadyOnTarget(
  target: BookSummaryRecord,
  sources: readonly BookSummaryRecord[],
  { changes, hasCover }: MergePlan,
): string[] {
  const given = sources.map((source) => fieldChangesOf(emptyBookLike(target), [source]));
  const named = [...SHOWN_IF_THERE, ...target.customFields.map(({ key }) => key)];
  const held = named.filter(
    (field) => !(field in changes) && given.some((values) => holdsGiven(target, values, field)),
  );
  return [...held, ...("identifiers" in changes ? [] : identifiersHeld(target, given)), ...(hasCover ? ["cover"] : [])];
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
  /** The Target Book's Fields that change; Comments and long-text columns as their lengths, since they are Book text. */
  fields: FieldDiff[];
  coverFrom: number | null;
  dataFiles: DataFileMove[];
  /** As in the plan. */
  dataFilesUnread?: true;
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
  error: StepError;
}

/** The step a merge stopped at because its write may be stored and one read did not show it done (ADR-0027). */
export interface UnconfirmedStep {
  step: MergeStep;
  error: MayBeWritten;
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
): Omit<MergePreview, keyof MergeReportBase | keyof PreviewConfirmation | "outcome"> {
  const facts = bookFacts([target, ...sources]);
  const longColumns = target.customFields.filter(({ datatype }) => datatype === "comments");
  const longTexts = new Set(["comments", ...longColumns.map(({ key }) => key)]);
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
    fields: pendingDiff(storedOf(target), plan.changes, dateColumnsOf(target.customFields)).map((diff) =>
      longTexts.has(diff.field) ? byLength(diff) : diff,
    ),
    coverFrom: plan.coverFrom,
    dataFiles: plan.dataFiles,
    ...(plan.dataFilesUnread && { dataFilesUnread: true }),
    alreadyThere: alreadyOnTarget(target, sources, plan),
    ...("unavailable" in annotations && { annotationsUnavailable: annotations.unavailable }),
  };
}

const lengthOf = (value: JsonValue): JsonValue => (typeof value === "string" ? charCount(value) : value);

/** A changed long text as the Preview shows it: it is Book text, so only its lengths. */
const byLength = ({ field, before, after }: FieldDiff): FieldDiff => ({
  field,
  before: lengthOf(before),
  after: lengthOf(after),
});
