// How a tool's parameters name Books: a number, a numeric string or a uuid (#473, #476), and the
// Book ids such a call names for the Server log.
import { z } from "zod";
import { numericBookRef } from "../../domain/book/book-ref.js";
import { CoercedIntOrString, jsonArray } from "./coerce.js";

const UUID_WORDS = "Its uuid works too, bare or as uuid:…";
const UUIDS_WORDS = "uuids work too, bare or as uuid:…";

/** A `book_id` parameter, described by `words` and then that a uuid works too. */
export const bookIdParam = (words = "The Book's book_id, as calibre_find_books gives it (42).") =>
  CoercedIntOrString().describe(`${words} ${UUID_WORDS}`);

/** A list of `book_id`s, described by `words` and then that uuids work too. */
export const bookIdsParam = (words: string, size?: { min: number; max: number }) =>
  jsonArray(CoercedIntOrString(), size).describe(`${words} ${UUIDS_WORDS}`);

/**
 * An item of a result's list of the Books a call named: a book id, or the uuid or other string that names
 * no Book. Any JSON value to the schema: spelled out, the two types cost the ADR-0010 budget 40 characters a list.
 */
export const resolvedBookRef = z.unknown();

/** The Book id a call's `book_id` names itself; none for a uuid, which the log never guesses. */
export const namedBookIds = (bookId: number | string): number[] => {
  const id = numericBookRef(bookId);
  return id === undefined ? [] : [id];
};
