// What is known about any chosen Books, Duplicates or not (#839): the verdict, a line per Book, what
// they share and where they differ, and their Annotation counts. Pure.
import type { BookSummaryRecord } from "../book/book.js";
import { calendarDay } from "../book/calendar-day.js";
import type { BookFacts, DifferFact, GroupFact, KnownBook, SharedFact } from "./duplicate-run.js";
import { groupVerdict } from "./duplicates.js";
import { differFacts, sharedFacts, summaryCandidate } from "./group-facts.js";

function knownBook(record: BookSummaryRecord): KnownBook {
  const isbn = record.identifiers["isbn"]?.trim();
  return {
    id: record.id,
    title: record.title,
    authors: record.authors,
    formats: record.formats ?? [],
    isbn: isbn ? isbn : null,
    published: record.published === undefined ? null : calendarDay(record.published),
    languages: record.languages,
    // read apart from the facts (readAnnotationCounts), for the Books that are shown (#491)
    annotationCount: null,
  };
}

/** The facts of the chosen Books, ordered by id. */
export function bookFacts(records: readonly BookSummaryRecord[]): BookFacts {
  // every fact lists its Books in the order given here
  const books = records.toSorted((a, b) => a.id - b.id).map(summaryCandidate);
  return {
    verdict: groupVerdict(books),
    books: books.map((book) => knownBook(book.record)),
    shared: sharedFacts(books),
    differ: differFacts(books),
  };
}

/** One Book as the model reads it. */
export function bookLine(book: KnownBook): string {
  const parts = [
    `${book.title} — ${book.authors.join(" & ") || "no authors"}`,
    book.formats.length === 0 ? "no Formats" : `Formats ${book.formats.join(", ")}`,
    book.isbn === null ? "no ISBN" : `ISBN ${book.isbn}`,
    ...(book.published === null ? [] : [`published ${book.published}`]),
    ...(book.languages.length === 0 ? [] : [`languages ${book.languages.join(", ")}`]),
    ...(typeof book.annotationCount === "number" ? [annotations(book.annotationCount)] : []),
  ];
  return `- Book ${book.id}: ${parts.join(" | ")}`;
}

const annotations = (n: number): string => `${n} ${n === 1 ? "Annotation" : "Annotations"}`;

/** What the Books share and where they differ, as the model reads it. */
export function factLines({ shared, differ }: Pick<BookFacts, "shared" | "differ">): string[] {
  return [`  Shared: ${factsWords(shared)}`, `  Differ: ${factsWords(differ)}`];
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
