// What is known about any chosen Books, Duplicates or not (#839): the verdict, a line per Book, what
// they share and where they differ, and their Annotation counts. Pure: the use-case hands in the read.
import { visibleAnnotations, type StoredAnnotation } from "../annotations/annotation.js";
import type { BookSummaryRecord } from "../book/book.js";
import { calendarDay } from "../book/calendar-day.js";
import type { ContentServerError } from "../content-server/content-server-error.js";
import { ok, type Result } from "../kernel/result.js";
import type {
  AnnotationsUnavailable,
  BookFacts,
  DifferFact,
  GroupFact,
  ChosenBook,
  SharedFact,
} from "./duplicate-run.js";
import { groupVerdict } from "./duplicates.js";
import { differFacts, sharedFacts, summaryCandidate } from "./group-facts.js";

function chosenBook(record: BookSummaryRecord): ChosenBook {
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
    books: books.map((book) => chosenBook(book.record)),
    shared: sharedFacts(books),
    differ: differFacts(books),
  };
}

/** One Book as the model reads it. */
export function bookLine(book: ChosenBook): string {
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

/** One fact as {@link factLines} puts it: `both_have_format PDF (Books 327, 1429)`. */
export function factWords({ fact, bookIds, value, sizes }: GroupFact<SharedFact | DifferFact>): string {
  const translation = fact === "languages_differ" ? ", likely a translation" : "";
  const books =
    sizes === undefined
      ? `Books ${bookIds.join(", ")}`
      : bookIds.map((id, i) => `Book ${id}: ${sizes[i]} bytes`).join(", ");
  return `${fact}${value === null ? "" : ` ${value}`} (${books})${translation}`;
}

/** Why no Book's Annotations can be read, as the model reads it. */
export const ANNOTATIONS_UNAVAILABLE_REASONS: Record<AnnotationsUnavailable, string> = {
  write_access_denied: "Calibre lets this login read no Annotations without write access.",
  calibre_too_old: "reading Annotations needs Calibre 9.18 or newer.",
};

/** The Annotation count of each Book asked for, or why this login gets none. */
export type AnnotationCounts = { counts: Map<number, number> } | { unavailable: AnnotationsUnavailable };

/** Each Book's highlights and bookmarks, read through the call the use-case gives. */
export async function readAnnotationCounts(
  bookIds: readonly number[],
  annotationsOf: (bookId: number) => Promise<Result<readonly StoredAnnotation[], ContentServerError>>,
): Promise<Result<AnnotationCounts, ContentServerError>> {
  const counts = new Map<number, number>();
  for (const id of bookIds) {
    // Sequential on purpose: one request at a time on the Content Server.
    const stored = await annotationsOf(id);
    if (stored.ok) counts.set(id, visibleAnnotations(stored.value).length);
    else {
      const reason = unavailable(stored.error);
      return reason ? ok({ unavailable: reason }) : stored;
    }
  }
  return ok({ counts });
}

/** Why no Book's Annotations can be read; undefined for a failure that fails the call. */
function unavailable({ code }: ContentServerError): AnnotationsUnavailable | undefined {
  return code === "write_access_denied" || code === "calibre_too_old" ? code : undefined;
}
