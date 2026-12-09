// What calibre_find_isbn finds in one Book's text (ADR-0041, #460): the ISBN candidates, how the
// call ended and the Metadata proposal when the candidates are unambiguous, and the rule that settles it. Pure.
import type { IsbnCandidate } from "../book/extract-isbn.js";
import { isbnToWrite, isValidIsbn, toIsbn13 } from "../book/isbn.js";

/** Why a call has no candidates: the text has no ISBN, or no text could be read at all. */
export type NoIsbnReason = "no_isbn_in_text" | "no_text_layer" | "no_readable_format" | "out_of_time";

/** How a call ended: a proposal, or why it has none. */
export type IsbnOutcome = "proposal" | "ambiguous" | "already_stored" | NoIsbnReason;

/** The change `calibre_update_book` takes to store the ISBN, always as ISBN-13 (ADR-0033). */
export interface IsbnProposal {
  changes: { identifiers: { isbn: string } };
}

/** The result of one calibre_find_isbn call. */
export interface IsbnFinding {
  libraryId: string;
  bookId: number;
  title: string;
  /** The Format the text came from, lower case; null when none was read. */
  format: string | null;
  /** The Book's `isbn` identifier as stored; null when it has none. */
  storedIsbn: string | null;
  /** Up to five, in the scan's rank order; their snippets are Book text. */
  candidates: IsbnCandidate[];
  outcome: IsbnOutcome;
  /** Set only when the outcome is `proposal`. */
  proposal: IsbnProposal | null;
  /** Whether the Write gate is off, so the proposal is applied in Calibre (Q18). */
  writesOff: boolean;
}

/** How the candidates and the stored ISBN settle the call: a proposal only for one ISBN that is not stored yet. */
export function settle(
  candidates: readonly IsbnCandidate[],
  storedIsbn: string | null,
):
  | { outcome: "proposal"; proposal: IsbnProposal }
  | { outcome: "ambiguous" | "already_stored" | "no_isbn_in_text"; proposal: null } {
  const [first] = candidates;
  if (first === undefined) return { outcome: "no_isbn_in_text", proposal: null };
  // an ISBN-10 and the ISBN-13 it converts to are one ISBN
  const found = new Set(candidates.map((c) => toIsbn13(c.isbn)));
  if (found.size > 1) return { outcome: "ambiguous", proposal: null };
  const isbn = isbnToWrite(first.isbn);
  // a stored ISBN that fails its checksum is no ISBN to keep
  if (storedIsbn !== null && isValidIsbn(storedIsbn) && toIsbn13(storedIsbn) === isbn) {
    return { outcome: "already_stored", proposal: null };
  }
  return { outcome: "proposal", proposal: { changes: { identifiers: { isbn } } } };
}
