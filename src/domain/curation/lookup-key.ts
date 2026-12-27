// What a Book is looked up by (#461): an ISBN, which names one edition, or its title with its first real
// author, which many editions share. The title of a raw file name is de-slugged (calibre-mcp #549). Pure.
import type { Book } from "../book/book.js";
import { isUsableTitle, slugTitleQuery } from "../book/filename-guess.js";
import { isbnToWrite, isValidIsbn } from "../book/isbn.js";
import { quotable } from "../book-text/long-value.js";
import { hasRealAuthor, isUnknownAuthor } from "./authors.js";
import type { LookupCandidate, LookupQuery } from "./metadata-lookup.js";

/** One key: how the report names it, what Calibre's sources are asked, and what to warn of when it finds the Book. */
export interface LookupKey {
  by: "isbn" | "title";
  name: string;
  query: LookupQuery;
  warnings: string[];
}

type KeyedBook = Pick<Book, "title" | "authors" | "identifiers">;

/** The key of a checksum-valid ISBN, asked for as ISBN-13. */
export function isbnKey(isbn: string): LookupKey {
  const isbn13 = isbnToWrite(isbn);
  return { by: "isbn", name: `isbn:${isbn13}`, query: { identifiers: { isbn: isbn13 } }, warnings: [] };
}

/** The key of the stored ISBN; undefined when the Book has none that passes its checksum. */
export function storedIsbnKey({ identifiers }: KeyedBook): LookupKey | undefined {
  const isbn = identifiers["isbn"];
  return isbn !== undefined && isValidIsbn(isbn) ? isbnKey(isbn) : undefined;
}

function titleKey({ authors }: KeyedBook, title: string, warnings: string[]): LookupKey {
  const author = authors.find((name) => !isUnknownAuthor(name) && hasRealAuthor([name]));
  return {
    by: "title",
    name: `title:${title}${author === undefined ? "" : ` / ${author}`}`,
    query: { title, ...(author !== undefined && { authors: [author] }) },
    warnings,
  };
}

/** The key of a title that is a real one; undefined for a raw file name. */
export const usableTitleKey = (book: KeyedBook): LookupKey | undefined =>
  isUsableTitle(book.title, book.authors) ? titleKey(book, book.title, []) : undefined;

/** The title key of a Book with no ISBN to ask by: the words of a raw file name when it has them, else its real title. */
export function deSluggedTitleKey(book: KeyedBook): LookupKey | undefined {
  const words = slugTitleQuery(book.title);
  if (words === undefined) return usableTitleKey(book);
  return titleKey(book, words, [
    `title query "${quotable(words)}" was derived from the filename-like title "${quotable(book.title)}"; verify the match before applying`,
  ]);
}

/** `found` with the ISBN it was found by, when the sources gave it none (as the Old server's Google Books did). */
export function withKeyIsbn(found: LookupCandidate, key: LookupKey): LookupCandidate {
  const isbn = found.identifiers?.["isbn"] ?? key.query.identifiers?.["isbn"];
  return isbn === undefined ? found : { ...found, identifiers: { ...found.identifiers, isbn } };
}
