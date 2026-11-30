// How FakeContentServer stores a set-fields write on its in-memory Book: each named Field replaced
// whole, as Calibre's set-fields does (#31 live probe), a date-only pubdate kept as UTC midnight, and
// a tag set in another case renamed on every Book, as Calibre keeps one tag per name (#245 recording).
import type { Book } from "../../src/domain/book/book.js";
import { sameItemName, type ChangeValue, type FieldChanges } from "../../src/domain/write/field-values.js";

const text = (value: ChangeValue): string | undefined =>
  typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;

const strings = (value: ChangeValue): string[] => (Array.isArray(value) ? [...value] : []);

const number = (value: ChangeValue): number => (typeof value === "number" ? value : Number(value));

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

function identifiers(value: ChangeValue): Record<string, string> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).flatMap(([scheme, id]) => (id === null ? [] : [[scheme, id]])));
}

/** One built-in Field set on `book`; false for a Field name Calibre does not have. */
function setBuiltIn(book: Book, field: string, value: ChangeValue): boolean {
  switch (field) {
    case "title":
      book.title = text(value) ?? "Unknown";
      return true;
    case "authors":
    case "tags":
    case "languages":
      book[field] = strings(value);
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
    default:
      return false;
  }
}

/** `book` with `changes` applied, a new object; undefined when a Field name is unknown. */
export function applyChanges(book: Book, changes: FieldChanges): Book | undefined {
  const next = structuredClone(book);
  for (const [field, value] of Object.entries(changes)) {
    if (field.startsWith("#")) {
      const column = next.customFields.find((c) => c.key === field);
      if (!column || (typeof value === "object" && value !== null && !Array.isArray(value))) return undefined;
      column.value = value;
    } else if (!setBuiltIn(next, field, value)) {
      return undefined;
    }
  }
  return next;
}

/**
 * Each tag of `written` that another Book of `books` carries in another case, respelled there: Calibre
 * keeps one tag per name in any case, so a change of case on one Book renames it on all (#245).
 */
export function renameTagCases(books: Book[], written: Book): void {
  for (const [at, book] of books.entries()) {
    if (book.id === written.id) continue;
    const tags = book.tags.map((tag) => written.tags.find((own) => sameItemName(own, tag)) ?? tag);
    if (tags.some((tag, i) => tag !== book.tags[i])) books[at] = { ...book, tags };
  }
}
