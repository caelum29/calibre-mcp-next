// The ISBN Metadata checks (#456): a Book with no ISBN, one that fails its checksum, and a valid one
// in another form than this server writes. Pure.
import { isbnToWrite, isValidIsbn, normalizeIsbn } from "../../book/isbn.js";
import type { CheckedBook } from "../metadata-check.js";
import { adviceOnly, issueOf, type BookRule } from "./rule.js";

/** The `isbn` identifier as stored, or undefined when the Book has none or only white space. */
function storedIsbn(book: CheckedBook): string | undefined {
  const isbn = book.identifiers["isbn"];
  return isbn === undefined || isbn.trim() === "" ? undefined : isbn;
}

/** How a valid ISBN other than a bare ISBN-13 is stored. */
const formOf = (isbn: string): string => (normalizeIsbn(isbn).length === 10 ? "as ISBN-10" : "with hyphens or spaces");

export const ISBN_CHECKS: Record<"no_isbn" | "isbn_invalid" | "isbn_not_13", BookRule> = {
  // split out of the Old server's missing_metadata (Spec #455): the list of Books to find an ISBN for
  no_isbn: (book) =>
    storedIsbn(book) === undefined
      ? issueOf(book, "no_isbn", {
          message: "No isbn identifier.",
          fix: adviceOnly(
            "Run calibre_find_isbn with this book_id: it reads the ISBN printed in the Book's text and proposes it.",
          ),
        })
      : undefined,
  // the right ISBN is not known, so only advice (Q6): a typo, an X typed as 0
  isbn_invalid: (book) => {
    const isbn = storedIsbn(book);
    if (isbn === undefined || isValidIsbn(isbn)) return undefined;
    return issueOf(book, "isbn_invalid", {
      message: `ISBN "${isbn}" fails its checksum.`,
      names: [isbn],
      fix: adviceOnly("Check the ISBN printed in the Book's text (a typo, an X typed as 0) and set the right one."),
    });
  },
  // a valid ISBN in another form than this server writes (ADR-0033): the fix is ready (Q6)
  isbn_not_13: (book) => {
    const isbn = storedIsbn(book);
    if (isbn === undefined || !isValidIsbn(isbn)) return undefined;
    const isbn13 = isbnToWrite(isbn);
    if (isbn13 === isbn) return undefined;
    return issueOf(book, "isbn_not_13", {
      message: `ISBN "${isbn}" is stored ${formOf(isbn)}.`,
      names: [isbn],
      fix: {
        advice: `Store it as the ISBN-13 ${isbn13}.`,
        tool: "calibre_update_book",
        changes: { identifiers: { isbn: isbn13 } },
      },
    });
  },
};
