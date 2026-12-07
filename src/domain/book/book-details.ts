// One Book's details, as `calibre_get_book` reports them. Pure: the use-case in app/get-book.ts
// gathers the facts. The tool maps it to its structuredContent.
import type { Book, CustomField, FieldValue } from "./book.js";
import { isEmptyValue, isShown, shownValue } from "./field-display.js";
import { oneLine } from "../kernel/one-line.js";

/**
 * A custom-column Field as the tool shows it, by the display table (#429): the value a structured
 * result carries, a series-like column's `index`, and its words, null when it is empty.
 */
export type ShownField = { key: string; name: string; value: FieldValue; index?: number; text: string | null };

/** The Book's Fields as the tool shows them: an empty single value is null, never left out. */
export type BookFields = {
  id: number;
  uuid: string;
  title: string;
  authors: string[];
  formats: string[];
  series: { name: string; index: number } | null;
  tags: string[];
  /** Stars, 0.5 to 5; null when unrated. */
  rating: number | null;
  identifiers: Record<string, string>;
  languages: string[];
  publisher: string | null;
  /** The day the human set in Calibre (`YYYY-MM-DD`, #393); null when Calibre has no date. */
  published: string | null;
  lastModified: string;
  customFields: ShownField[];
};

export type BookDetails = {
  libraryId: string;
  /** The Book's page in Calibre's web UI, for the user to check a result in one click. */
  link: string;
  book: BookFields;
};

/**
 * The Content Server URL a link starts with: without a login, even one the URL was given with, as a
 * link is shown to the model and the human (#183), and without trailing slashes.
 */
export function serverBase(serverUrl: string): string {
  const url = new URL(serverUrl);
  url.username = "";
  url.password = "";
  return url.href.replace(/\/+$/, "");
}

/**
 * `<server>/#book_id=…&library_id=…&panel=book_details`: the web UI keeps its state in the URL
 * fragment, keys sorted (Calibre's src/pyj/book_list/router.pyj and ajax.pyj `encode_query`).
 */
export function webUiLink(serverUrl: string, libraryId: string, bookId: number): string {
  return `${serverBase(serverUrl)}/#book_id=${bookId}&library_id=${encodeURIComponent(libraryId)}&panel=book_details`;
}

/**
 * `<server>/get/<FORMAT>/<id>/<library>`: downloads one Format file from the Content Server. It never
 * carries the login: the browser that opens it asks for its own. The Book card and calibre_get_book share it (#183).
 */
export function downloadLink(
  serverUrl: string,
  { libraryId, bookId, format }: { libraryId: string; bookId: number; format: string },
): string {
  return `${serverBase(serverUrl)}/get/${encodeURIComponent(format.toUpperCase())}/${bookId}/${encodeURIComponent(libraryId)}`;
}

/** `calibre://view-book/<library>/<id>/<FORMAT>`: opens a Book in the local Calibre viewer (#24). */
export function viewerLink(libraryId: string, bookId: number, format: string): string {
  return `calibre://view-book/${encodeURIComponent(libraryId)}/${bookId}/${encodeURIComponent(format.toUpperCase())}`;
}

/** The Library has no Book with this id; `id` is printed as the call gave it. */
export interface BookNotFound {
  code: "book_not_found";
  id: string;
  libraryId: string;
}

/** A custom value as the display table shows it; a long-text column never reaches here (see bookFields). */
function shownField({ key, name, datatype, value, index }: CustomField): ShownField {
  const shown = shownValue(datatype, value, index);
  // an empty value keeps Calibre's form on the wire; one the table counts as none (0 stars) is null
  const wire = shown?.value ?? (isEmptyValue(value) ? value : null);
  return { key, name, value: wire, ...(index !== undefined && { index }), text: shown?.text ?? null };
}

export function bookFields(book: Book): BookFields {
  return {
    id: book.id,
    uuid: book.uuid,
    title: book.title,
    authors: book.authors,
    formats: book.formats,
    series: book.series ?? null,
    tags: book.tags,
    // null when the table counts it as none: Calibre keeps an unrated Book's rating as 0 stars
    rating: shownValue("rating", book.rating) === null ? null : book.rating,
    identifiers: book.identifiers,
    languages: book.languages,
    publisher: book.publisher ?? null,
    published: book.published === undefined ? null : (shownValue("datetime", book.published)?.text ?? book.published),
    lastModified: book.lastModified,
    // Calibre's long-text columns are free HTML from the web and from files, so they are left out.
    customFields: book.customFields.filter((field) => isShown(field.datatype)).map((field) => shownField(field)),
  };
}

/** What an empty Field shows, so the model never reads "undefined" or a blank. */
export const DASH = "—";

/** A value after its label: its words on one line, or the dash when it has none. */
function orDash(text: string | null): string {
  const one = text === null ? "" : oneLine(text);
  return one === "" ? DASH : one;
}

/** A standard Field's value, by the display table row of its Calibre datatype (#429). */
const standardValue = (datatype: string, value: FieldValue, index?: number): string =>
  orDash(shownValue(datatype, value, index)?.text ?? null);

function fieldLines(book: BookFields): string[] {
  const identifiers = Object.entries(book.identifiers).map(([scheme, value]) => `${scheme}:${value}`);
  return [
    `Authors: ${standardValue("text", book.authors)}`,
    `Formats: ${standardValue("text", book.formats)}`,
    `Series: ${standardValue("series", book.series?.name ?? null, book.series?.index)}`,
    `Tags: ${standardValue("text", book.tags)}`,
    `Rating: ${standardValue("rating", book.rating)}`,
    `Publisher: ${standardValue("text", book.publisher)}`,
    `Published: ${standardValue("datetime", book.published)}`,
    `Languages: ${standardValue("text", book.languages)}`,
    `Identifiers: ${standardValue("text", identifiers)}`,
    ...book.customFields.map((field) => `${oneLine(field.name)} (${field.key}): ${orDash(field.text)}`),
  ];
}

/** The Book as text: a heading line, one line per Field, then its uuid, last change and web UI link. */
export function formatBookDetails(details: BookDetails): string {
  const { book } = details;
  return [
    `Book ${book.id} in Library ${details.libraryId}: ${oneLine(book.title)}`,
    ...fieldLines(book),
    `UUID: ${book.uuid}`,
    `Last modified: ${book.lastModified}`,
    `Open in Calibre: ${details.link}`,
  ].join("\n");
}

export function describeBookNotFound(error: BookNotFound): string {
  return (
    `Library ${error.libraryId} has no Book with id ${oneLine(error.id)}. Find the Book with calibre_find_books ` +
    "(by title, author or tag) and pass the book_id it gives. If the Book may be in another Library, pass library_id " +
    "as one of the Library IDs calibre_list_libraries gives."
  );
}
