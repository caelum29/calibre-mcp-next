// How the FakeContentServer sorts a search's Books as Calibre 9.20 does (#392): by each Field of the
// Sort in turn, a Book with no value as Calibre stores it (undated as year 101, unrated or an unset
// number as 0, no series before any), ties in ascending id order. `title` is the order the search
// matched them in, which the fake holds as Calibre's order by title. A Field the fake does not hold is unknown.
import type { Book, CustomField } from "../../src/domain/book/book.js";
import type { SortTerm } from "../../src/domain/book/sort.js";

/** What one Book sorts by for one Field: compared as numbers, else as text, then by the number after it. */
type Key = { value: number | string; index?: number };

/** Calibre's date for "no date": 101-01-01, which sorts before every real one. */
const UNDEFINED_DATE = "0101-01-01T00:00:00+00:00";

const textKey = (value: string | string[] | undefined): Key => ({
  value: Array.isArray(value) ? value.join(", ") : (value ?? ""),
});

const STANDARD = new Map<string, (book: Book, position: number) => Key>([
  ["title", (_book: Book, position: number) => ({ value: position })],
  ["authors", (book: Book) => textKey(book.authors)],
  ["pubdate", (book: Book) => ({ value: book.published ?? UNDEFINED_DATE })],
  ["timestamp", (book: Book) => ({ value: book.added })],
  ["last_modified", (book: Book) => ({ value: book.lastModified })],
  ["rating", (book: Book) => ({ value: book.rating })],
  ["series", (book: Book) => ({ value: book.series?.name ?? "", index: book.series?.index ?? 0 })],
  ["publisher", (book: Book) => textKey(book.publisher)],
  ["tags", (book: Book) => textKey(book.tags)],
  ["languages", (book: Book) => textKey(book.languages)],
  ["uuid", (book: Book) => ({ value: book.uuid })],
]);

/** A custom column's value as Calibre sorts it: a missing one by its datatype's default. */
function customKey(field: CustomField | undefined, datatype: string): Key {
  const value = field?.value ?? null;
  if (datatype === "datetime") return { value: typeof value === "string" ? value : UNDEFINED_DATE };
  if (["int", "float", "rating"].includes(datatype)) return { value: typeof value === "number" ? value : 0 };
  if (datatype === "series") return { value: typeof value === "string" ? value : "", index: field?.index ?? 0 };
  return textKey(typeof value === "string" || Array.isArray(value) ? value : String(value ?? ""));
}

function compareKeys(a: Key, b: Key): number {
  const byValue =
    typeof a.value === "number" && typeof b.value === "number"
      ? a.value - b.value
      : String(a.value).localeCompare(String(b.value));
  return byValue === 0 ? (a.index ?? 0) - (b.index ?? 0) : byValue;
}

/** A Library as the fake holds it for sorting: its Books in Calibre's order by title, its custom columns' datatypes. */
export interface HeldLibrary {
  books: readonly Book[];
  /** Each custom column's datatype by its lookup name. */
  customColumns: ReadonlyMap<string, string>;
}

type KeyOf = (book: Book, position: number) => Key;

/** How a Book is keyed for one Field, or undefined for a Field the fake does not hold. */
function keyerOf(field: string, customColumns: ReadonlyMap<string, string>): KeyOf | undefined {
  const name = field.toLowerCase();
  const standard = STANDARD.get(name);
  if (standard !== undefined) return standard;
  const datatype = customColumns.get(name);
  if (datatype === undefined) return undefined;
  return (book) =>
    customKey(
      book.customFields.find((f) => f.key === name),
      datatype,
    );
}

/**
 * The `ids` a search matched among `held` Books, in Calibre's order by title, sorted by `terms`; undefined when a term names a Field the fake does not
 * hold, which Calibre answers with 404.
 */
export function sortedIds(held: HeldLibrary, ids: readonly number[], terms: readonly SortTerm[]): number[] | undefined {
  const keyers: { keyOf: KeyOf; sign: number }[] = [];
  for (const { field, descending } of terms) {
    const keyOf = keyerOf(field, held.customColumns);
    if (keyOf === undefined) return undefined;
    keyers.push({ keyOf, sign: descending ? -1 : 1 });
  }
  const books = new Map(held.books.map((book) => [book.id, book]));
  const matched = ids.map((id, i) => ({ id, i, book: books.get(id) }));
  const compareBooks = (left: (typeof matched)[number], right: (typeof matched)[number]): number => {
    // an id no Book has keeps the order it was matched in
    if (left.book === undefined || right.book === undefined) return left.i - right.i;
    for (const { keyOf, sign } of keyers) {
      const order = compareKeys(keyOf(left.book, left.i), keyOf(right.book, right.i));
      if (order !== 0) return sign * order;
    }
    return 0;
  };
  // Calibre lists Books equal in every Field in ascending id order.
  return matched.toSorted((a, b) => compareBooks(a, b) || a.id - b.id).map(({ id }) => id);
}
