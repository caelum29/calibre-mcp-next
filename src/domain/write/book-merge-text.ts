// The texts of calibre_merge_books (#493): the Preview, in-band or as the form the human answers, the merge
// that ran, one that stopped, a declined one, and why a call is refused. Every fact of structuredContent is in
// them too (ADR-0010); a title, author or Field value over 200 characters is fenced on its own (#478). Pure.
import { fenceLongValues, isLongValue, LONG_VALUE_CHARS, type FenceLongValue } from "../book-text/long-value.js";
import { UNTRUSTED_FENCE_LEGEND } from "../book-text/untrusted-fence.js";
import { DATA_FILES_SINCE } from "../book/book-files.js";
import { describeContentServerError } from "../content-server/content-server-error.js";
import { ANNOTATIONS_UNAVAILABLE_REASONS, bookLine, factLines } from "../curation/book-facts.js";
import type { DuplicateVerdict } from "../curation/duplicates.js";
import type { JsonValue } from "../kernel/json.js";
import { cut, oneLine } from "../kernel/one-line.js";
import {
  MAX_SOURCE_BOOKS,
  type BooksMerged,
  type DoneStep,
  type FailedStep,
  type MergeCall,
  type MergeDeclined,
  type MergeInvalid,
  type MergePreview,
  type MergeStep,
  type MergeStopped,
  type UnconfirmedStep,
} from "./book-merge.js";
import type { RefusedCall } from "./confirmation-text.js";
import type { FieldDiff } from "./book-update.js";
import { describeNoBookFound, type NoBookFound } from "./removal.js";
import { idList, type WrapMetadata } from "./report-lines.js";

const TOOL = "calibre_merge_books";

/** How a refused Confirmation names this tool. */
export const MERGE_CALL: RefusedCall = {
  tool: TOOL,
  undone: "merged",
  callParams: "other Books, another order of source_ids or another Library",
};

/** `Book 1429` or `Books 1429, 1500`. */
const books = (ids: readonly number[]): string => `Book${ids.length === 1 ? "" : "s"} ${idList(ids)}`;

const mergeOf = ({ targetId, sourceIds, libraryId }: MergeCall & { libraryId: string }): string =>
  `${books(sourceIds)} into Book ${targetId} of Library ${libraryId}`;

/** What a verdict that is not `same` warns of, said before anything else (Spec #483, story 32). */
const VERDICT_WARNINGS: Record<Exclude<DuplicateVerdict, "same">, string> = {
  "edition?":
    "Verdict edition?: only one title names a later edition, so these may be two editions. Merge them only if one Book should hold both.",
  different:
    "Verdict different: these Books do not look like the same work. Merge them only if one Book should hold them all.",
};

/** The verdict's warning, said before anything else; none for `same`. */
const verdictWarning = ({ facts }: MergePreview): string[] =>
  facts.verdict === "same" ? [] : [VERDICT_WARNINGS[facts.verdict]];

/** What the Target Book already holds of the Source Books, so a re-run after a merge that stopped shows it as there. */
const alreadyThereLine = ({ targetId, alreadyThere: fields }: MergePreview): string[] =>
  fields.length === 0 ? [] : [`Already on Book ${targetId}, so not written: ${fields.join(", ")}.`];

const DATA_FILES_UNREAD = `Any Data files of the Source Books go to the trash with them: this Calibre does not list them, and merging them needs Calibre ${DATA_FILES_SINCE} or newer.`;

/** What goes to the trash with the Source Books: their Annotations, and Data files Calibre does not list. */
function lossNotes({ facts, annotationsUnavailable, dataFilesUnread }: MergePreview): string[] {
  const unknown = annotationsUnavailable && ANNOTATIONS_UNAVAILABLE_REASONS[annotationsUnavailable];
  const annotated = facts.books.flatMap(({ id, annotationCount: count }) =>
    count ? [`Book ${id} has ${count} Annotation${count === 1 ? "" : "s"}: they go to the trash with it.`] : [],
  );
  return [
    ...annotated,
    ...(unknown === undefined
      ? []
      : [`Any Annotations of the Source Books go to the trash with them; how many is unknown: ${unknown}`]),
    ...(dataFilesUnread ? [DATA_FILES_UNREAD] : []),
  ];
}

/** What a Preview warns of and what is already there, for structuredContent; the text says each at its place. */
export const mergeNotes = (preview: MergePreview): string[] => [
  ...verdictWarning(preview),
  ...lossNotes(preview),
  // a field of their own would pass the schema budget (ADR-0010)
  ...dataFileWords(preview),
  ...alreadyThereLine(preview),
];

/** `value` with each of its strings put through `show`. */
function mapText(value: JsonValue, show: (text: string) => string): JsonValue {
  if (typeof value === "string") return show(value);
  if (Array.isArray(value)) return value.map((item) => mapText(item, show));
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, mapText(item, show)]));
}

/** The Preview as both channels show its values from outside the Library: a long one in the fence, any other on one line. */
export function shownPreview(preview: MergePreview, fenceLong: FenceLongValue): MergePreview {
  const show = (value: string): string => (isLongValue(value) ? fenceLong(value) : oneLine(value));
  const { facts, fields } = preview;
  return {
    ...preview,
    facts: {
      ...facts,
      books: facts.books.map((book) => ({
        ...book,
        title: show(book.title),
        authors: book.authors.map(show),
        isbn: book.isbn === null ? null : show(book.isbn),
      })),
    },
    fields: fields.map(({ field, before, after }) => ({
      field,
      before: mapText(before, show),
      after: mapText(after, show),
    })),
  };
}

/** A Field value as a line shows it: a list and the identifiers whole, since the human confirms each of them. */
function valueWords(value: JsonValue): string {
  if (value === null) return "none";
  if (Array.isArray(value)) return value.map(valueWords).join(", ") || "none";
  if (typeof value !== "object") return String(value);
  const entries = Object.entries(value).map(([key, item]) => `${key} ${valueWords(item)}`);
  return entries.join(", ") || "none";
}

/** Each Format of the Source Books: whether it moves, and whose copy the merge keeps when it does not. */
export function formatWords({ formats, targetId }: MergePreview): string[] {
  const keeper = (format: string): number =>
    formats.find((move) => move.action === "moves" && move.format === format)?.sourceId ?? targetId;
  return formats.map(({ format, sourceId, action, size }) => {
    const file = `${format} of Book ${sourceId}${size === undefined ? "" : ` (${size} bytes)`}`;
    return action === "moves"
      ? `${file} moves to Book ${targetId}`
      : `${file} is dropped with Book ${sourceId}: the merge keeps the copy of Book ${keeper(format)}`;
  });
}

/** A Data file's name on a line of its own length: a path of folders has no limit. */
const fileName = (name: string): string => cut(oneLine(name), LONG_VALUE_CHARS);

/** Each Data file of the Source Books: the name it gets on the Target Book, or that the same file is there. */
function dataFileWords({ dataFiles, targetId }: MergePreview): string[] {
  return dataFiles.map(({ name, sourceId, size, action, as }) => {
    const file = `Data file ${fileName(name)} of Book ${sourceId} (${size} bytes)`;
    if (action === "already_there") {
      return `${file} is not added again: Book ${targetId} has or gets the same file as ${fileName(as)}`;
    }
    return `${file} moves to Book ${targetId}${as === name ? "" : ` as ${fileName(as)}: another file has its name`}`;
  });
}

/** The Target Book's Fields that change, the cover it gets among them, as Calibre takes it as a Field. */
export const fieldChanges = ({ fields, coverFrom }: MergePreview): FieldDiff[] =>
  coverFrom === null ? fields : [...fields, { field: "cover", before: null, after: `the cover of Book ${coverFrom}` }];

/** A heading with its lines, or with `none` on it. */
const listed = (heading: string, lines: readonly string[]): string[] =>
  lines.length === 0 ? [`${heading}: none.`] : [`${heading}:`, ...lines.map((line) => `- ${line}`)];

/** What the merge does and what it is based on, the same for the model and for the human's form. */
function planLines(preview: MergePreview): string[] {
  const { facts, targetId } = preview;
  return [
    ...(facts.verdict === "same" ? ["Verdict same."] : []),
    ...facts.books.map((book) => `${bookLine(book)} | ${book.link}${book.id === targetId ? " (Target Book)" : ""}`),
    ...factLines(facts),
    ...listed("Formats of the Source Books", formatWords(preview)),
    ...listed("Data files of the Source Books", dataFileWords(preview)),
    ...listed(
      `Fields of Book ${targetId} that change`,
      fieldChanges(preview).map(({ field, before, after }) => `${field}: ${valueWords(before)} → ${valueWords(after)}`),
    ),
    ...alreadyThereLine(preview),
    ...lossNotes(preview),
  ];
}

/** The in-band Preview: the whole merge, and how to apply it once the user says yes. */
export function formatMergePreview(preview: MergePreview, wrap: WrapMetadata): string {
  let fenced = false;
  const shown = shownPreview(
    preview,
    fenceLongValues((text) => {
      fenced = true;
      return wrap(text);
    }),
  );
  return [
    ...verdictWarning(preview),
    `This is a preview, nothing merged yet: it would merge ${mergeOf(preview)} and send the Source Books to Calibre's trash, where the user can restore them.`,
    ...(fenced ? [UNTRUSTED_FENCE_LEGEND] : []),
    ...planLines(shown),
    `Show this to the user. Only after the user says yes, call ${TOOL} again with the same target_id, source_ids and confirmation "${preview.confirmation}". It expires at ${preview.expiresAt}, and is refused if any of these Books changes first.`,
  ].join("\n");
}

/** The form message the human answers: the whole merge, unfenced, since a human reads it. */
export function formatMergeQuestion(preview: MergePreview): string {
  return [
    ...verdictWarning(preview),
    `Merge ${mergeOf(preview)}? The Source Books then go to Calibre's trash, where you can restore them.`,
    ...planLines(shownPreview(preview, (value) => value)),
  ].join("\n");
}

/** One step, as a report names it in both channels. */
export function stepWords(step: MergeStep): string {
  switch (step.step) {
    case "format":
      return `add ${step.format} of Book ${step.sourceId}`;
    case "fields": {
      const fields = Object.keys(step.changes).join(", ");
      const cover = step.coverFrom === null ? "" : `the cover of Book ${step.coverFrom}`;
      return `write ${[fields, cover].filter(Boolean).join(" and ")}`;
    }
    case "data_file":
      return `add Data file ${fileName(step.name)} of Book ${step.sourceId}${step.as === step.name ? "" : ` as ${fileName(step.as)}`}`;
    case "trash":
      return `send ${books(step.bookIds)} to Calibre's trash`;
  }
}

/** A step done, and how it is known when Calibre's answer was lost. */
export const doneWords = (step: DoneStep): string =>
  `${stepWords(step)}${step.confirmedByReRead ? " (confirmed by re-read: Calibre's answer was lost)" : ""}`;

/** A merge that ran to its end. */
export function formatBooksMerged(merged: BooksMerged): string {
  return [
    `Books merged: ${mergeOf(merged)}. The user can check Book ${merged.targetId} at ${merged.link} and restore the Source Books from Calibre's trash.`,
    ...listed("Done", merged.steps.map(doneWords)),
  ].join("\n");
}

/** The step that failed and why, with its code, as a tool's error reads. */
export const failureWords = ({ step, error }: FailedStep): string =>
  `${stepWords(step)}: [${error.code}] ${describeContentServerError(error)}`;

/** The step whose outcome is unknown, and what the one read after it showed. */
function unconfirmedWords({ step, error, gone }: UnconfirmedStep): string {
  const answer = error.status === undefined ? "sent no answer" : `answered HTTP ${error.status}`;
  const read =
    step.step === "trash" && gone.length > 0
      ? `found ${books(gone)} gone and ${books(remaining(step.bookIds, gone))} still in the Library`
      : "did not show it done, so it may or may not have been applied";
  return `${stepWords(step)}: [${error.code}] the Content Server at ${error.url} ${answer}, and one read afterwards ${read}`;
}

const remaining = (ids: readonly number[], gone: readonly number[]): number[] => ids.filter((id) => !gone.includes(id));

/** How to finish a merge that stopped; a Source Book in the trash is not named again, since it would be refused. */
function finishLine(stopped: MergeStopped): string {
  const { targetId, sourceIds } = stopped;
  const gone = "unconfirmed" in stopped ? stopped.unconfirmed.gone : [];
  const left = gone.length > 0 ? ` [${remaining(sourceIds, gone).join(", ")}]` : "";
  // an unconfirmed removal may have moved them
  const inPlace = "failed" in stopped || stopped.unconfirmed.step.step !== "trash";
  return (
    `${inPlace ? "The Source Books are still in the Library. " : ""}To finish, call ${TOOL} again with the same target_id ` +
    `and source_ids${left}: its new Preview shows what Book ${targetId} already has and what is left.`
  );
}

/** What a stopped merge says besides the steps done and the one that failed, for both channels. */
export const stoppedNotes = (stopped: MergeStopped): string[] => [
  ...("unconfirmed" in stopped ? [`Unconfirmed: ${unconfirmedWords(stopped.unconfirmed)}.`] : []),
  ...stopped.notRun.map((step) => `Not done: ${stepWords(step)}`),
  finishLine(stopped),
];

/** A merge that stopped part way: each step as done, failed, unconfirmed or not done, and how to finish. */
export function formatMergeStopped(stopped: MergeStopped): string {
  return [
    `The merge of ${mergeOf(stopped)} is incomplete: it stopped part way. The user can check Book ${stopped.targetId} at ${stopped.link}.`,
    ...listed("Done", stopped.steps.map(doneWords)),
    ...("failed" in stopped ? [`Failed: ${failureWords(stopped.failed)}`] : []),
    ...stoppedNotes(stopped),
  ].join("\n");
}

/** An id of the call is no Book: with the Target Book there, a missing Source Book may be in the trash after a merge. */
export function describeMergeBookNotFound(
  error: NoBookFound & { libraryId: string },
  targetId: number | string,
): string {
  const unknown = describeNoBookFound(error);
  if (error.ids.includes(targetId)) return unknown;
  return (
    `${unknown} If an earlier merge named it as a Source Book, that merge may be done and the Book in Calibre's trash: ` +
    `check Book ${targetId} with calibre_get_book, and name only Source Books still in the Library.`
  );
}

/** The human said no: nothing changed, and the model should not ask again unprompted. */
export const formatMergeDeclined = ({ libraryId, targetId, sourceIds }: MergeDeclined): string =>
  `The user declined: nothing merged. ${books([targetId, ...sourceIds])} stay as they are in Library ${libraryId}. Do not call again unless the user asks.`;

/** Why a call names no Book merge, and what to pass instead. */
export function describeMergeInvalid(error: MergeInvalid): string {
  switch (error.reason) {
    case "no_sources":
      return `source_ids is empty. Name 1 to ${MAX_SOURCE_BOOKS} Books to merge into target_id.`;
    case "target_in_sources":
      return `Book ${error.targetId} is target_id and in source_ids too. Name the Book to keep as target_id only.`;
    case "too_many_sources":
      return `source_ids names ${error.count} Books, over ${error.max} per call. Merge them in several calls with the same target_id.`;
  }
}
