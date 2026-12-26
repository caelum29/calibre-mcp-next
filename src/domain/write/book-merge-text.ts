// The texts of calibre_merge_books (#493): the Preview, in-band or as the form the human answers, the merge
// that ran, one that stopped, a declined one, and why a call is refused. Every fact of structuredContent is in
// them too (ADR-0010); a title, author or Field value over 200 characters is fenced on its own (#478). Pure.
import { fenceLongValues, isLongValue, type FenceLongValue } from "../book-text/long-value.js";
import { UNTRUSTED_FENCE_LEGEND } from "../book-text/untrusted-fence.js";
import { describeContentServerError } from "../content-server/content-server-error.js";
import { ANNOTATIONS_UNAVAILABLE_REASONS, bookLine, factLines } from "../curation/book-facts.js";
import type { DuplicateVerdict } from "../curation/duplicates.js";
import type { JsonValue } from "../kernel/json.js";
import { oneLine } from "../kernel/one-line.js";
import {
  MAX_SOURCE_BOOKS,
  type BooksMerged,
  type FailedStep,
  type MergeCall,
  type MergeDeclined,
  type MergeInvalid,
  type MergePreview,
  type MergeStep,
  type MergeStopped,
} from "./book-merge.js";
import type { RefusedCall } from "./confirmation-text.js";
import type { FieldDiff } from "./book-update.js";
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

// #495 merges them; until then a human who confirms must know what the merge leaves behind
const NOT_MERGED =
  "Custom column values and Data files of the Source Books are not merged: they go to the trash with them.";

/** The verdict's warning, said before anything else; none for `same`. */
const verdictWarning = ({ facts }: MergePreview): string[] =>
  facts.verdict === "same" ? [] : [VERDICT_WARNINGS[facts.verdict]];

/** What goes to the trash with the Source Books: their Annotations, and what this server does not merge. */
function lossNotes({ facts, annotationsUnavailable }: MergePreview): string[] {
  const unknown = annotationsUnavailable && ANNOTATIONS_UNAVAILABLE_REASONS[annotationsUnavailable];
  const annotated = facts.books.flatMap(({ id, annotationCount: count }) =>
    count ? [`Book ${id} has ${count} Annotation${count === 1 ? "" : "s"}: they go to the trash with it.`] : [],
  );
  return [
    ...annotated,
    ...(unknown === undefined
      ? []
      : [`Any Annotations of the Source Books go to the trash with them; how many is unknown: ${unknown}`]),
    NOT_MERGED,
  ];
}

/** What a Preview warns of, for structuredContent; the text says each at its place. */
export const mergeNotes = (preview: MergePreview): string[] => [...verdictWarning(preview), ...lossNotes(preview)];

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
    ...listed(
      `Fields of Book ${targetId} that change`,
      fieldChanges(preview).map(({ field, before, after }) => `${field}: ${valueWords(before)} → ${valueWords(after)}`),
    ),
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
    case "trash":
      return `send ${books(step.bookIds)} to Calibre's trash`;
  }
}

const doneLines = (steps: readonly MergeStep[]): string[] => ["Done:", ...steps.map((step) => `- ${stepWords(step)}`)];

/** A merge that ran to its end. */
export function formatBooksMerged(merged: BooksMerged): string {
  return [
    `Books merged: ${mergeOf(merged)}. The user can check Book ${merged.targetId} at ${merged.link} and restore the Source Books from Calibre's trash.`,
    ...doneLines(merged.steps),
  ].join("\n");
}

/** The step that failed and why, with its code, as a tool's error reads. */
export const failureWords = ({ step, error }: FailedStep): string =>
  `${stepWords(step)}: [${error.code}] ${describeContentServerError(error)}`;

/** A merge that wrote something and then failed. */
export function formatMergeStopped(stopped: MergeStopped): string {
  return [
    `The merge of ${mergeOf(stopped)} stopped part way. The user can check Book ${stopped.targetId} at ${stopped.link}.`,
    ...doneLines(stopped.steps),
    ...("failed" in stopped ? [`Failed: ${failureWords(stopped.failed)}`] : []),
    `No step after it ran. To finish, call ${TOOL} again with the same target_id and source_ids: its new Preview shows what is left.`,
  ].join("\n");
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
