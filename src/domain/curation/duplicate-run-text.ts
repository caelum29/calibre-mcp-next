// The text of a calibre_find_duplicates run (ADR-0010): every fact of its structuredContent, since
// some clients show only the text. Each group carries its verdict, its Books, what they share and
// where they differ, its Target Book and how to merge it. Pure.
import { fenceLongWithLegend, type FenceLongValue } from "../book-text/long-value.js";
import type { UntrustedFence } from "../book-text/untrusted-fence.js";
import { sentExpressionLine } from "../book/sent-expression.js";
import { ANNOTATIONS_UNAVAILABLE_REASONS, bookLine, factLines } from "./book-facts.js";
import type { DuplicateGroupReport, AnnotationsUnavailable, DuplicateRun, TargetRule } from "./duplicate-run.js";
import { MAX_COMPARED_BOOKS } from "./duplicate-run.js";

/**
 * What a run says when the Write gate is off (Spec #483 Q14): the human turns writes on, or merges in Calibre,
 * whose merge keeps the first Book selected.
 */
export const DUPLICATES_WRITES_OFF_NOTE =
  'Writes are off, so this server merges no Books: merge a group with calibre_merge_books once the user sets CALIBRE_MCP_ENABLE_WRITE=1 and restarts this server, or in Calibre with "Merge book records", deleting the other records, its Target Book selected first.';

/** How a group is merged; with writes off the tool is not listed, and the note above says what to do. */
const MERGE_A_GROUP =
  " Merge a group with calibre_merge_books: its Target Book as target_id, its Source Books as source_ids.";

// no counts, so the Target Book rule that reads them could not run
const UNKNOWN_COUNTS = "Annotation counts are unknown, so no Target Book was chosen by them:";

/** What a run says when its Books have no Annotation counts (#491). */
export const ANNOTATIONS_UNAVAILABLE_NOTES: Record<AnnotationsUnavailable, string> = {
  write_access_denied: `${UNKNOWN_COUNTS} ${ANNOTATIONS_UNAVAILABLE_REASONS.write_access_denied}`,
  calibre_too_old: `${UNKNOWN_COUNTS} ${ANNOTATIONS_UNAVAILABLE_REASONS.calibre_too_old}`,
};

/** Why a Target Book was chosen, in the model's words. */
const RULE_WORDS: Record<TargetRule, string> = {
  formats: "most Formats",
  isbn: "a checksum-valid ISBN",
  fields: "more filled Fields",
  annotations: "has Annotations",
  lowest_id: "the lowest id, all else equal",
};

/** `run` with each long title, author and stored ISBN of its Books fenced. */
export function fenceDuplicateRun(run: DuplicateRun, fenceLong: FenceLongValue): DuplicateRun {
  const books = (group: DuplicateGroupReport): DuplicateGroupReport["books"] =>
    group.books.map((book) => ({
      ...book,
      title: fenceLong(book.title),
      authors: book.authors.map((author) => fenceLong(author)),
      isbn: book.isbn === null ? null : fenceLong(book.isbn),
    }));
  return { ...run, groups: run.groups.map((group) => ({ ...group, books: books(group) })) };
}

/** The run as the model reads it: what was compared, one page of groups, and how to go on; long values inside `fence`. */
export function formatDuplicateRun(plain: DuplicateRun, fence?: UntrustedFence): string {
  const long = fence && fenceLongWithLegend((text) => fence.wrap(text));
  const run = long ? fenceDuplicateRun(plain, long.fenceLong) : plain;
  const shown = run.groups.length;
  return [
    `Compared ${run.compared} of the ${plural(run.libraryBooks, "Book")} in Library ${run.libraryId} to find the Duplicates of ${selectionWords(run)}: ${plural(run.total, "Duplicate group")}.`,
    ...(long?.legend() ?? []),
    ...sentLine(run),
    ...run.hints,
    ...cappedLine(run),
    ...notFoundLine(run),
    ...(run.annotationsUnavailable === undefined ? [] : [ANNOTATIONS_UNAVAILABLE_NOTES[run.annotationsUnavailable]]),
    ...(run.total === 0 && !run.capped ? [`No Duplicates found among the ${run.compared} Books compared.`] : []),
    ...(shown === 0 ? [] : [`Showing ${shown} of ${plural(run.total, "group")}.${run.writesOff ? "" : MERGE_A_GROUP}`]),
    ...run.groups.flatMap((group) => groupLines(group, run.bookIds !== null || run.query !== null)),
    ...(run.writesOff ? [DUPLICATES_WRITES_OFF_NOTE] : []),
    ...(run.nextCursor === null ? [] : [`Next: cursor ${run.nextCursor}`]),
  ].join("\n");
}

/** One group: its verdict, a line per Book, its facts, its Target Book and how to merge it. */
function groupLines(group: DuplicateGroupReport, narrowed: boolean): string[] {
  const ids = group.books.map((book) => book.id);
  const sources = group.sourceIds.join(", ");
  return [
    `Group of Books ${ids.join(", ")}: verdict ${group.verdict}`,
    ...group.books.map((book) => `${bookLine(book)}${narrowed && !book.selected ? " (outside the selection)" : ""}`),
    ...factLines(group),
    `  Target Book ${group.targetId} (rule ${group.targetRule}: ${RULE_WORDS[group.targetRule]}); Source Books ${sources}.`,
  ];
}

function selectionWords({ query, bookIds, selected, capped }: DuplicateRun): string {
  const found = capped ? "" : ` (${selected} in the Library)`;
  if (bookIds !== null) return `book_ids ${bookIds.join(", ")}${found}`;
  return query === null ? "every Book" : `query ${query}${capped ? "" : ` (${plural(selected, "Book")} matched)`}`;
}

/** Names the expression Calibre got, when the query was rewritten for it. */
function sentLine({ query, sentQuery }: DuplicateRun): string[] {
  return query === null || sentQuery === null ? [] : [sentExpressionLine(query, sentQuery)];
}

/** A capped run compared nothing: it says so, so it is never mistaken for "no Duplicates" (Spec #483 Q4). */
function cappedLine({ capped, libraryBooks, libraryId, query, bookIds, selected }: DuplicateRun): string[] {
  if (!capped) return [];
  if (query === null && bookIds === null) {
    return [
      `Capped: Library ${libraryId} holds ${libraryBooks} Books, more than the ${MAX_COMPARED_BOOKS} a run over every Book compares, so no Books were compared. Pass query or book_ids to find the Duplicates of those Books.`,
    ];
  }
  return [
    `Capped: the selection holds ${selected} Books, more than the ${MAX_COMPARED_BOOKS} this tool compares in one run, so no Books were compared. Narrow query or book_ids.`,
  ];
}

function notFoundLine({ notFound }: DuplicateRun): string[] {
  return notFound.length === 0 ? [] : [`No Book has book_ids ${notFound.join(", ")}.`];
}

const plural = (n: number, noun: string): string => `${n} ${n === 1 ? noun : `${noun}s`}`;
