// How FakeContentServer stores a set-fields write on its in-memory Book: each named Field replaced
// whole, as Calibre's set-fields does (#31 live probe), a date-only pubdate kept as UTC midnight,
// a languages entry that is no ISO 639-3 code dropped (#290 recording), and Comments and a comments
// column stored with their ends stripped, none when empty, never sanitised (#514, #517).
import type { Book, CustomField } from "../../src/domain/book/book.js";
import type { ChangeValue, FieldChanges } from "../../src/domain/write/field-values.js";
import { authorToAuthorSort } from "../../src/domain/curation/authors.js";
import { sameItemName } from "../../src/domain/write/field-values.js";
import { languageCode } from "../../src/domain/write/language-codes.js";

const text = (value: ChangeValue): string | undefined =>
  typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;

const strings = (value: ChangeValue): string[] => (Array.isArray(value) ? [...value] : []);

/**
 * Whether Calibre stores a languages entry as it is (#290 recording). It drops a placeholder or a 639-2/B code
 * silently; a name or a 639-1 code, which Calibre would map, is dropped too, as the domain sends neither.
 */
function isStoredLanguage(entry: string): boolean {
  const code = languageCode(entry);
  return code.ok && code.value === entry;
}

const number = (value: ChangeValue): number => (typeof value === "number" ? value : Number(value));

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

function identifiers(value: ChangeValue): Record<string, string> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).flatMap(([scheme, id]) => (id === null ? [] : [[scheme, id]])));
}

/**
 * The authors set as Calibre does (#634 probe): a change beyond case computes the author sort again, so a
 * hand-set one is lost; the same authors, or a change of case alone, keep it.
 */
function setAuthors(book: Book, authors: string[]): void {
  const same =
    authors.length === book.authors.length && authors.every((name, i) => sameItemName(name, book.authors[i] ?? ""));
  book.authors = authors;
  if (!same) book.authorSort = authors.map(authorToAuthorSort).join(" & ");
}

/** The author sort as stored (#634 probe): a run of whitespace one space, the ends trimmed, none when empty. */
function setAuthorSort(book: Book, value: ChangeValue): void {
  const given = text(value)?.replaceAll(/\s+/g, " ");
  if (given === undefined) delete book.authorSort;
  else book.authorSort = given;
}

/** One built-in Field set on `book`; false for a Field name Calibre does not have. */
function setBuiltIn(book: Book, field: string, value: ChangeValue): boolean {
  switch (field) {
    case "title":
      book.title = text(value) ?? "Unknown";
      return true;
    case "authors":
      setAuthors(book, strings(value));
      return true;
    case "author_sort":
      setAuthorSort(book, value);
      return true;
    case "tags":
      book.tags = strings(value);
      return true;
    case "languages":
      book.languages = strings(value).filter((entry) => isStoredLanguage(entry));
      return true;
    case "identifiers":
      book.identifiers = identifiers(value);
      return true;
    case "rating":
      book.rating = number(value);
      return true;
    default:
      return setOptional(book, field, value);
  }
}

function setOptional(book: Book, field: string, value: ChangeValue): boolean {
  const given = text(value);
  switch (field) {
    case "series":
      if (given === undefined) delete book.series;
      else book.series = { name: given, index: book.series?.index ?? 1 };
      return true;
    case "series_index":
      if (book.series) book.series.index = number(value);
      return true;
    case "publisher":
      if (given === undefined) delete book.publisher;
      else book.publisher = given;
      return true;
    case "pubdate":
      if (given === undefined) delete book.published;
      else book.published = DATE_ONLY.test(given) ? `${given}T00:00:00+00:00` : given;
      return true;
    // stored with its ends stripped, none when empty, never sanitised (#514 recordings)
    case "comments":
      if (given === undefined) delete book.comments;
      else book.comments = given;
      return true;
    default:
      return false;
  }
}

const NAME_AND_NUMBER = /^(.+?)\s+\[([\d.]+)\]$/;

/**
 * A custom column set as Calibre 9.21 stores it (#495 probe): a series-like one from `Classics [2]`, its number kept
 * when the value gives none (1 when there is none), and a long text as Comments are, ends stripped, none when empty (#514).
 */
function setColumn(column: CustomField, value: Exclude<ChangeValue, Record<string, string | null>>): void {
  if (column.datatype === "comments") column.value = text(value) ?? null;
  else if (column.datatype === "series" && typeof value === "string") {
    const [, name = value, index = column.index ?? 1] = NAME_AND_NUMBER.exec(value) ?? [];
    column.value = name;
    column.index = Number(index);
  } else column.value = value;
}

/** `book` with `changes` applied, a new object; undefined when a Field name is unknown. */
export function applyChanges(book: Book, changes: FieldChanges): Book | undefined {
  const next = structuredClone(book);
  // a series keeps an index sent before it, as Calibre does (#494 probe), so the index is set after its series
  const { series_index: index, ...others } = changes;
  for (const [field, value] of Object.entries(index === undefined ? others : { ...others, series_index: index })) {
    if (field.startsWith("#")) {
      const column = next.customFields.find((c) => c.key === field);
      if (!column || (typeof value === "object" && value !== null && !Array.isArray(value))) return undefined;
      setColumn(column, value);
    } else if (!setBuiltIn(next, field, value)) {
      return undefined;
    }
  }
  return next;
}
