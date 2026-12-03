// The lines the Write reports share (#292): how many Books, their ids, their titles and authors inside
// the Untrusted fence (GLOSSARY), and the ids a call named that are no Book. Removal, bulk update and
// Category item texts take them from here, so a wording change is made once. Pure.

/** Puts Calibre metadata (titles, authors) inside the result's Untrusted fence (#117). */
export type WrapMetadata = (text: string) => string;

/** What a name line shows of a Book. */
interface NamedBook {
  id: number;
  title: string;
  authors: readonly string[];
}

/** `1 Book` or `3 Books`. */
export function bookCount(_n: number): string {
  throw new Error("not implemented");
}

/** Book ids as one list, in the order given. */
export function idList(_ids: readonly number[]): string {
  throw new Error("not implemented");
}

/** One Book's title and authors, as the human and the fence show them. */
export function named(_book: NamedBook): string {
  throw new Error("not implemented");
}

/** The titles and authors of `books` inside the fence, after the legend that says what they are. */
export function fencedNames(_books: readonly NamedBook[], _wrap: WrapMetadata): string[] {
  throw new Error("not implemented");
}

/** The ids no found Book has. */
export function missingFrom(_ids: readonly number[], _found: readonly { id: number }[]): number[] {
  throw new Error("not implemented");
}

/** The ids the call named that are no Book of the Library; no line when there are none. */
export function notFoundLine(_libraryId: string, _notFound: readonly number[]): string[] {
  throw new Error("not implemented");
}
