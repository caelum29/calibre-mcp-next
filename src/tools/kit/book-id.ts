// The `book_id` of the single-Book read tools: a number, a numeric string or a uuid (#473), and the
// Book ids such a call names for the Server log.
import { z } from "zod";
import { numericBookRef } from "../../domain/book/book-ref.js";

const UUID_WORDS = "Its uuid works too, bare or as uuid:…";

/**
 * A `book_id` parameter, described by `words` and then that a uuid works too. No `CoercedInt`: a
 * preprocess inside the union drops `book_id` from the listed `required`; a numeric string goes
 * through as a string, which the Book-ref resolver reads.
 */
export const bookIdParam = (words = "The Book's book_id, as calibre_find_books gives it (42).") =>
  z.union([z.number().int(), z.string().min(1)]).describe(`${words} ${UUID_WORDS}`);

/** The Book id a call's `book_id` names itself; none for a uuid, which the log never guesses. */
export const namedBookIds = (bookId: number | string): number[] => {
  const id = numericBookRef(bookId);
  return id === undefined ? [] : [id];
};
