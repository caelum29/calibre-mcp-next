// The standard Fields a Sort can name (GLOSSARY: Field, Sort), listed once by lookup name (#430):
// the sort key, the values calibre_find_books shows for them and the refusal of an unknown `sort`
// all read this list. A custom column brings its own datatype and needs no row here. Pure.
import type { Book, BookSnapshot, CustomField } from "./book.js";
import type { CalibreDatatype } from "./field-display.js";

/** What a found Book holds of the standard Fields: what the Book summaries read gives (#392). */
export interface StandardFieldSource
  extends
    Pick<Book, "title" | "authors" | "added">,
    Partial<
      Pick<BookSnapshot, "series" | "rating" | "published" | "lastModified" | "publisher" | "tags" | "languages">
    > {}

/** A Field's value in one Book, as a custom column holds it: Calibre's JSON value and a series' number. */
export type FieldReading = Pick<CustomField, "value" | "index">;

/** What a found Book shows of a standard Field: Calibre's datatype for it, and its value in the Book. */
interface Shows {
  datatype: CalibreDatatype;
  value: (book: StandardFieldSource) => FieldReading;
}

/** A standard Field, by its lookup name. */
export interface StandardField {
  /** Lookup name, as a query and a Sort write it (`pubdate`). */
  key: string;
  /** Absent for a Field the Book summaries read does not give (`size`): a Book shows nothing for it. */
  shows?: Shows;
  /** The Book's line already shows the value, so its sort key adds none. */
  inBookLine?: true;
  /**
   * A date Calibre stamps itself, a moment in time rather than a day (GLOSSARY, Field): its sort key
   * shows the instant after this word, which says which date it is.
   */
  stamped?: string;
  /** What the refusal of an unknown `sort` adds after the name: `timestamp (added)`. */
  meaning?: string;
  /** The refusal of an unknown `sort` does not name it. */
  unnamed?: true;
}

const text = (value: (book: StandardFieldSource) => string | string[] | undefined): Shows => ({
  datatype: "text",
  value: (book) => ({ value: value(book) ?? null }),
});

const date = (value: (book: StandardFieldSource) => string | undefined): Shows => ({
  datatype: "datetime",
  value: (book) => ({ value: value(book) ?? null }),
});

/** The standard Fields, in the order the refusal of an unknown `sort` names them. */
export const STANDARD_FIELDS: readonly StandardField[] = [
  { key: "title", shows: text((book) => book.title), inBookLine: true },
  { key: "authors", shows: text((book) => book.authors), inBookLine: true },
  {
    key: "series",
    shows: {
      datatype: "series",
      value: (book) =>
        book.series === undefined ? { value: null } : { value: book.series.name, index: book.series.index },
    },
  },
  { key: "rating", shows: { datatype: "rating", value: (book) => ({ value: book.rating ?? null }) } },
  { key: "pubdate", shows: date((book) => book.published) },
  { key: "timestamp", shows: date((book) => book.added), stamped: "added", meaning: "added" },
  { key: "last_modified", shows: date((book) => book.lastModified), stamped: "modified" },
  { key: "publisher", shows: text((book) => book.publisher) },
  { key: "tags", shows: text((book) => book.tags) },
  // Calibre sorts by it; the Book summaries read does not give it.
  { key: "size" },
  // It shows a sort key since #420, but the refusal, written before, does not name it: naming it
  // would change a tool's text, which #430 does not.
  { key: "languages", shows: text((book) => book.languages), unnamed: true },
];

const BY_KEY: ReadonlyMap<string, StandardField> = new Map(STANDARD_FIELDS.map((field) => [field.key, field]));

/** The standard Field with lookup name `key`; undefined for a custom column or a name Calibre lacks. */
export const standardField = (key: string): StandardField | undefined => BY_KEY.get(key);
