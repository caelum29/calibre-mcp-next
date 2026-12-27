// The lines the Write reports share (#292): how many Books, their ids, their titles and authors inside
// the Untrusted fence (GLOSSARY), and the ids a call named that are no Book. Removal, bulk update and
// Category item texts take them from here, so a wording change is made once. Pure.
import type { ResolvedBookRef } from "../book/book-ref.js";
import { UNTRUSTED_FENCE_LEGEND } from "../book-text/untrusted-fence.js";

/** Puts Calibre metadata (titles, authors) inside the result's Untrusted fence (#117). */
export type WrapMetadata = (text: string) => string;

/** What a name line shows of a Book. */
interface NamedBook {
  id: number;
  title: string;
  authors: readonly string[];
}

/** `1 Book` or `3 Books`. */
export const bookCount = (n: number): string => `${n} Book${n === 1 ? "" : "s"}`;

/** Book ids as one list, in the order given. */
export const idList = (ids: readonly ResolvedBookRef[]): string => ids.join(", ");

/** One Book's title and authors, as the human and the fence show them. */
export const named = ({ id, title, authors }: NamedBook): string =>
  `Book ${id}: ${title}${authors.length > 0 ? `, by ${authors.join(", ")}` : ""}`;

/** The titles and authors of `books` inside the fence, after the legend that says what they are. */
export const fencedNames = (books: readonly NamedBook[], wrap: WrapMetadata): string[] => [
  `${UNTRUSTED_FENCE_LEGEND} Titles and authors as Calibre stores them:`,
  wrap(books.map(named).join("\n")),
];

/** The ids no found Book has, and every ref that names no Book. */
export const missingFrom = <Id extends ResolvedBookRef>(ids: readonly Id[], found: readonly { id: number }[]): Id[] => {
  const seen = new Set<ResolvedBookRef>(found.map((book) => book.id));
  return ids.filter((id) => !seen.has(id));
};

/** The ids the call named that are no Book of the Library; no line when there are none. */
export const notFoundLine = (libraryId: string, notFound: readonly ResolvedBookRef[]): string[] =>
  notFound.length > 0 ? [`Not found in Library ${libraryId}, so left out: ${idList(notFound)}.`] : [];
