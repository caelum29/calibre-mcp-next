// The Duplicate groups a calibre_find_duplicates run reports (Spec #483, #490): the one Duplicate rule
// over every Book of a Library, kept when a group holds a Book of the selection, each with its facts,
// its Books as the model reads them, and its Target Book. Pure.
import type { BookSummaryRecord } from "../book/book.js";
import { calendarDay } from "../book/calendar-day.js";
import type { CandidateBook } from "../book/normalize.js";
import type { DuplicateBook, DuplicateGroupReport } from "./duplicate-run.js";
import { duplicateGroups } from "./duplicates.js";
import { differFacts, sharedFacts, type FactBook } from "./group-facts.js";
import { targetOf } from "./target-book.js";

/** A Book as the Duplicate rule reads it, with its summary beside it. */
type Candidate = CandidateBook & FactBook;

/** A Book summary as the Duplicate rule reads it. */
export function summaryCandidate(record: BookSummaryRecord): Candidate {
  const { id, title, authors, identifiers, published } = record;
  const candidate: CandidateBook = { id, title, authors, identifiers };
  if (published !== undefined) candidate.pubdate = published;
  return { ...candidate, record, candidate };
}

function bookOf(record: BookSummaryRecord, selected: boolean): DuplicateBook {
  const isbn = record.identifiers["isbn"]?.trim();
  return {
    id: record.id,
    title: record.title,
    authors: record.authors,
    formats: record.formats ?? [],
    isbn: isbn ? isbn : null,
    published: record.published === undefined ? null : calendarDay(record.published),
    languages: record.languages,
    selected,
    // read for the page's groups only, after the groups are cut (#491)
    annotationCount: null,
  };
}

/** A group's Target Book, the rule that chose it, and the other Books. */
function targetFields(records: readonly BookSummaryRecord[], counts?: ReadonlyMap<number, number>) {
  const { targetId, rule } = targetOf(records, counts);
  const sourceIds = records.flatMap((record) => (record.id === targetId ? [] : [record.id]));
  return { targetId, targetRule: rule, sourceIds };
}

function reportOf(
  group: { books: Candidate[]; verdict: DuplicateGroupReport["verdict"] },
  selected: ReadonlySet<number>,
) {
  const records = group.books.map((book) => book.record);
  return {
    verdict: group.verdict,
    books: records.map((record) => bookOf(record, selected.has(record.id))),
    shared: sharedFacts(group.books),
    differ: differFacts(group.books),
    ...targetFields(records),
  } satisfies DuplicateGroupReport;
}

/**
 * The Duplicate groups among `books` (every Book of a Library, or every Book linked to a selected one)
 * that hold a Book of `selected`,
 * ordered by their lowest Book id; a group lists every Book of it, selected or not (Spec #483 Q4b).
 */
export function duplicateReports(
  books: readonly BookSummaryRecord[],
  selected: ReadonlySet<number>,
): DuplicateGroupReport[] {
  return duplicateGroups(books.map(summaryCandidate))
    .filter((group) => group.books.some((book) => selected.has(book.id)))
    .map((group) => reportOf(group, selected));
}

/**
 * The groups with each Book's Annotation count, and the Target Book ranked by it (Spec #483 Q5);
 * `books` holds the summaries of the groups' Books, `counts` their Annotations.
 */
export function annotatedReports(
  groups: readonly DuplicateGroupReport[],
  books: readonly BookSummaryRecord[],
  counts: ReadonlyMap<number, number>,
): DuplicateGroupReport[] {
  const records = new Map(books.map((book) => [book.id, book]));
  return groups.map((group) => {
    const members = group.books.flatMap(({ id }) => records.get(id) ?? []);
    return {
      ...group,
      books: group.books.map((book) => ({ ...book, annotationCount: counts.get(book.id) ?? 0 })),
      ...targetFields(members, counts),
    };
  });
}
