// One Book's details, as `calibre_get_book` reports them. Pure: the use-case in app/get-book.ts
// gathers the facts. The tool maps it to its structuredContent.
import type { Book, CustomField, FieldValue } from "./book.js";
import { calendarDay } from "./calendar-day.js";
import { oneLine } from "../kernel/one-line.js";

/**
 * A custom-column Field as the tool shows it: a series-like column with its `index`, a rating
 * column marked `inStars`, so the text writes them as the Book's own series and Rating (#398).
 */
export type ShownField = { key: string; name: string; value: FieldValue; index?: number; inStars?: true };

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

/**
 * Calibre's comments and long-text (`comments`) columns are free HTML from the web and from
 * files, so they are left out. The Untrusted fence (#21) exists now, but no tool wraps them in it yet.
 */
const isLongText = (field: CustomField): boolean => field.datatype === "comments";

export function bookFields(book: Book): BookFields {
  return {
    id: book.id,
    uuid: book.uuid,
    title: book.title,
    authors: book.authors,
    formats: book.formats,
    series: book.series ?? null,
    tags: book.tags,
    rating: book.rating > 0 ? book.rating : null,
    identifiers: book.identifiers,
    languages: book.languages,
    publisher: book.publisher ?? null,
    published: book.published === undefined ? null : calendarDay(book.published),
    lastModified: book.lastModified,
    customFields: book.customFields
      .filter((field) => !isLongText(field))
      .map(({ key, name, datatype, value, index }) => ({
        key,
        name,
        value,
        ...(index !== undefined && { index }),
        ...(datatype === "rating" && { inStars: true as const }),
      })),
  };
}

/** What an empty Field shows, so the model never reads "undefined" or a blank. */
export const DASH = "—";

const list = (values: readonly string[]): string => (values.length > 0 ? oneLine(values.join(", ")) : DASH);
const single = (value: string | null): string => (value === null || value.trim() === "" ? DASH : oneLine(value));

function valueText(value: FieldValue): string {
  if (Array.isArray(value)) return list(value);
  if (typeof value === "boolean") return value ? "yes" : "no";
  return typeof value === "number" ? String(value) : single(value);
}

/** A custom value as the Book's own Fields write theirs: a rating in stars, a series-like name with its number. */
function shownText({ value, index, inStars }: ShownField): string {
  if (inStars && typeof value === "number") return `${value} of 5 stars`;
  if (index !== undefined && typeof value === "string") return `${oneLine(value)} [${index}]`;
  return valueText(value);
}

function fieldLines(book: BookFields): string[] {
  const series = book.series ? `${oneLine(book.series.name)} [${book.series.index}]` : DASH;
  const identifiers = Object.entries(book.identifiers).map(([scheme, value]) => `${scheme}:${value}`);
  return [
    `Authors: ${list(book.authors)}`,
    `Formats: ${list(book.formats)}`,
    `Series: ${series}`,
    `Tags: ${list(book.tags)}`,
    `Rating: ${book.rating === null ? DASH : `${book.rating} of 5 stars`}`,
    `Publisher: ${single(book.publisher)}`,
    `Published: ${single(book.published)}`,
    `Languages: ${list(book.languages)}`,
    `Identifiers: ${list(identifiers)}`,
    ...book.customFields.map((field) => `${oneLine(field.name)} (${field.key}): ${shownText(field)}`),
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
