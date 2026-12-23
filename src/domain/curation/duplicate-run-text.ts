// The text of a calibre_find_duplicates run (ADR-0010): every fact of its structuredContent, since
// some clients show only the text. Each group carries its verdict, its Books, what they share and
// where they differ, its Target Book and how to merge it. Pure.
import { sentExpressionLine } from "../book/sent-expression.js";
import type {
  DuplicateBook,
  DuplicateGroupReport,
  AnnotationsUnavailable,
  DuplicateRun,
  GroupFact,
  TargetRule,
  DifferFact,
  SharedFact,
} from "./duplicate-run.js";
import { MAX_COMPARED_BOOKS } from "./duplicate-run.js";

/**
 * What a run says when the Write gate is off (Spec #483 Q14): the groups stand, and the human merges
 * them in Calibre. #493 names calibre_merge_books here once that tool exists.
 */
export const DUPLICATES_WRITES_OFF_NOTE =
  'Writes are off, so this server merges no Books: merge a group in Calibre with "Merge book records", deleting the other records, its Target Book selected first.';

/** How a group is merged until this server can (#493): Calibre merges into the first Book selected. */
const MERGE_IN_CALIBRE =
  'Merge a group in Calibre with "Merge book records", deleting the other records: select its Target Book first, then its Source Books.';

/** What a run says when its Books have no Annotation counts (#491). */
export const ANNOTATIONS_UNAVAILABLE_NOTES: Record<AnnotationsUnavailable, string> = {
  write_access_denied:
    "Annotation counts are unknown, so no Target Book was chosen by them: Calibre lets this login read no Annotations without write access.",
  calibre_too_old:
    "Annotation counts are unknown, so no Target Book was chosen by them: reading Annotations needs Calibre 9.18 or newer.",
};

/** Why a Target Book was chosen, in the model's words. */
const RULE_WORDS: Record<TargetRule, string> = {
  formats: "most Formats",
  isbn: "a checksum-valid ISBN",
  fields: "more filled Fields",
  annotations: "has Annotations",
  lowest_id: "the lowest id, all else equal",
};

/** The run as the model reads it: what was compared, one page of groups, and how to go on. */
export function formatDuplicateRun(run: DuplicateRun): string {
  const shown = run.groups.length;
  return [
    `Compared ${run.compared} of the ${plural(run.libraryBooks, "Book")} in Library ${run.libraryId} to find the Duplicates of ${selectionWords(run)}: ${plural(run.total, "Duplicate group")}.`,
    ...sentLine(run),
    ...run.hints,
    ...cappedLine(run),
    ...notFoundLine(run),
    ...(run.annotationsUnavailable === undefined ? [] : [ANNOTATIONS_UNAVAILABLE_NOTES[run.annotationsUnavailable]]),
    ...(run.total === 0 && !run.capped ? [`No Duplicates found among the ${run.compared} Books compared.`] : []),
    ...(shown === 0 ? [] : [`Showing ${shown} of ${plural(run.total, "group")}. ${MERGE_IN_CALIBRE}`]),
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
    ...group.books.map((book) => bookLine(book, narrowed)),
    `  Shared: ${factsWords(group.shared)}`,
    `  Differ: ${factsWords(group.differ)}`,
    `  Target Book ${group.targetId} (rule ${group.targetRule}: ${RULE_WORDS[group.targetRule]}); Source Books ${sources}.`,
  ];
}

function bookLine(book: DuplicateBook, narrowed: boolean): string {
  const parts = [
    `${book.title} — ${book.authors.join(" & ") || "no authors"}`,
    book.formats.length === 0 ? "no Formats" : `Formats ${book.formats.join(", ")}`,
    book.isbn === null ? "no ISBN" : `ISBN ${book.isbn}`,
    ...(book.published === null ? [] : [`published ${book.published}`]),
    ...(book.languages.length === 0 ? [] : [`languages ${book.languages.join(", ")}`]),
    ...(typeof book.annotationCount === "number" ? [plural(book.annotationCount, "Annotation")] : []),
  ];
  const outside = narrowed && !book.selected ? " (outside the selection)" : "";
  return `- Book ${book.id}: ${parts.join(" | ")}${outside}`;
}

function factsWords(facts: readonly GroupFact<SharedFact | DifferFact>[]): string {
  return facts.length === 0 ? "nothing" : facts.map(factWords).join("; ");
}

function factWords({ fact, bookIds, value, sizes }: GroupFact<SharedFact | DifferFact>): string {
  const translation = fact === "languages_differ" ? ", likely a translation" : "";
  const books =
    sizes === undefined
      ? `Books ${bookIds.join(", ")}`
      : bookIds.map((id, i) => `Book ${id}: ${sizes[i]} bytes`).join(", ");
  return `${fact}${value === null ? "" : ` ${value}`} (${books})${translation}`;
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
