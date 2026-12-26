// The Duplicate groups a calibre_find_duplicates run reports (Spec #483, #490): the one Duplicate rule
// over every Book of a Library, kept when a group holds a Book of the selection, each with the facts of
// its Books, which of them the selection names, and its Target Book. Pure.
import type { BookSummaryRecord } from "../book/book.js";
import { bookFacts } from "./book-facts.js";
import type { DuplicateGroupReport } from "./duplicate-run.js";
import { duplicateGroups } from "./duplicates.js";
import { summaryCandidate } from "./group-facts.js";
import { targetOf } from "./target-book.js";

export { summaryCandidate };

/** A group's Target Book, the rule that chose it, and the other Books. */
function targetFields(records: readonly BookSummaryRecord[], counts?: ReadonlyMap<number, number>) {
  const { targetId, rule } = targetOf(records, counts);
  const sourceIds = records.flatMap((record) => (record.id === targetId ? [] : [record.id]));
  return { targetId, targetRule: rule, sourceIds };
}

function reportOf(records: readonly BookSummaryRecord[], selected: ReadonlySet<number>): DuplicateGroupReport {
  const facts = bookFacts(records);
  return {
    ...facts,
    books: facts.books.map((book) => ({ ...book, selected: selected.has(book.id) })),
    ...targetFields(records),
  };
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
    .map((group) =>
      reportOf(
        group.books.map((book) => book.record),
        selected,
      ),
    );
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
