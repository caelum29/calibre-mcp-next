// The searches that find a Book's Duplicates, answered from the held Books as Calibre 9.21 does (#802):
// `title:"…"` and `identifiers:isbn:…` joined by `or`. The Book records contract holds it to Calibre.
import { foldAccents } from "../../../src/domain/book/normalize.js";
import type { FakeBook } from "./state.js";

// a leading `=`, `~` or `^` is another match kind, which the fake does not answer
const TITLE = /^title:"(?![=~^])((?:\\["\\]|[^"\\])*)"$/;
// digits and a final X only, as the Duplicate searches send an ISBN
const ISBN = /^identifiers:isbn:(\d+X?)$/;

/** Punctuation (`&`, `#`) and spacing do not count in a title; symbols such as `+` do. */
const squash = (text: string): string => foldAccents(text.toLowerCase()).replaceAll(/[\s\p{P}]+/gu, "");

// A large Library is searched once per selected Book: squashing every title on each search is slow
const squashedTitles = new Map<string, string>();

function squashedTitle(title: string): string {
  const squashed = squashedTitles.get(title) ?? squash(title);
  squashedTitles.set(title, squashed);
  return squashed;
}

/** The ids of the Books whose title holds the text of `title:"…"`, or that hold one of the ISBNs; undefined for any other expression. */
export function duplicateSearchIds(books: readonly FakeBook[], query: string): number[] | undefined {
  const holds = holding(query);
  return holds && books.flatMap((book) => (holds(book) ? [book.id] : []));
}

function holding(query: string): ((book: FakeBook) => boolean) | undefined {
  const title = TITLE.exec(query)?.[1];
  if (title !== undefined) {
    const wanted = squash(title.replaceAll(/\\(.)/g, "$1"));
    return (book) => squashedTitle(book.title).includes(wanted);
  }
  // The whole value only: the recordings cannot tell it from the substring match Calibre makes
  const isbns = new Set(query.split(" or ").map((term) => ISBN.exec(term)?.[1]));
  if (isbns.has(undefined)) return undefined;
  return (book) => isbns.has(book.identifiers["isbn"]);
}
