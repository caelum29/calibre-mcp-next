// The `book_id` of the single-Book read tools: a number, a numeric string or a uuid (#473), and the
// Book ids such a call names for the Server log.
import { numericBookRef } from "../../domain/book/book-ref.js";
import { CoercedIntOrString } from "./coerce.js";

const UUID_WORDS = "Its uuid works too, bare or as uuid:…";

/** A `book_id` parameter, described by `words` and then that a uuid works too. */
export const bookIdParam = (words = "The Book's book_id, as calibre_find_books gives it (42).") =>
  CoercedIntOrString().describe(`${words} ${UUID_WORDS}`);

/** The Book id a call's `book_id` names itself; none for a uuid, which the log never guesses. */
export const namedBookIds = (bookId: number | string): number[] => {
  const id = numericBookRef(bookId);
  return id === undefined ? [] : [id];
};
