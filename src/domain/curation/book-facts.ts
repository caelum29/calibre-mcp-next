// What is known about any chosen Books, Duplicates or not (#839): the verdict, a line per Book, what
// they share and where they differ, and their Annotation counts. Pure.
import type { BookSummaryRecord } from "../book/book.js";
import type { BookFacts, KnownBook } from "./duplicate-run.js";

/** The facts of the chosen Books, ordered by id. */
export function bookFacts(records: readonly BookSummaryRecord[]): BookFacts {
  throw new Error(`not implemented: bookFacts of ${records.length} Books`);
}

/** One Book as the model reads it. */
export function bookLine(book: KnownBook): string {
  throw new Error(`not implemented: bookLine of ${book.id}`);
}

/** What the Books share and where they differ, as the model reads it. */
export function factLines(facts: Pick<BookFacts, "shared" | "differ">): string[] {
  throw new Error(`not implemented: factLines of ${facts.shared.length}`);
}
