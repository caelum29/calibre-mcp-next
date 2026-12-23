// The searches that find a Book's Duplicates, answered from the held Books as Calibre 9.21 does (#802):
// `title:"…"` and `identifiers:isbn:…` joined by `or`. The Book records contract holds it to Calibre.
import { foldAccents } from "../../../src/domain/book/normalize.js";
import type { FakeBook } from "./state.js";

// a leading `=`, `~` or `^` is another match kind, which the fake does not answer
const TITLE = /^title:"(?![=~^])((?:\\["\\]|[^"\\])*)"$/;
const ISBN = "identifiers:isbn:";

/** Punctuation (`&`, `#`) and spacing do not count in a title; symbols such as `+` do. */
const squash = (text: string): string => foldAccents(text.toLowerCase()).replaceAll(/[\s\p{P}]+/gu, "");

/** The ids of the Books whose title holds the text of `title:"…"`, or that hold one of the ISBNs; undefined for any other expression. */
export function duplicateSearchIds(books: readonly FakeBook[], query: string): number[] | undefined {
  const holds = holding(query);
  return holds && books.flatMap((book) => (holds(book) ? [book.id] : []));
}

function holding(query: string): ((book: FakeBook) => boolean) | undefined {
  const title = TITLE.exec(query)?.[1];
  if (title !== undefined) {
    const wanted = squash(title.replaceAll(/\\(.)/g, "$1"));
    return (book) => squash(book.title).includes(wanted);
  }
  const terms = query.split(" or ");
  if (!terms.every((term) => term.startsWith(ISBN))) return undefined;
  // Calibre matches an identifier's value as a substring
  const isbns = terms.map((term) => term.slice(ISBN.length));
  return (book) => isbns.some((isbn) => book.identifiers["isbn"]?.includes(isbn) === true);
}
