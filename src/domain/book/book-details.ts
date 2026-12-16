// One Book's details, as `calibre_get_book` reports them. Pure: the use-case in app/get-book.ts
// gathers the facts. The tool maps it to its structuredContent.
import { UNTRUSTED_FENCE_LEGEND, type UntrustedFence } from "../book-text/untrusted-fence.js";
import type { Book, CustomField, FieldValue } from "./book.js";
import { isShown, shownValue, wireValue, type CalibreDatatype } from "./field-display.js";
import { shownLongText, type LongTextView } from "./long-text.js";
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

/** A custom column of datatype comments as calibre_get_book shows it (#472): its text, null when it has none. */
export interface LongTextColumn {
  key: string;
  name: string;
  text: string | null;
}

/**
 * A Book's long text, by the long-text display rule (#472): its Comments and its custom columns of
 * datatype comments, in Calibre's column order. Text from outside the Library: shown only fenced.
 */
export interface LongTexts {
  comments: string | null;
  columns: LongTextColumn[];
}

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

/** A custom value as the display table shows it; a long-text column never reaches here (see longTextsOf). */
function shownField({ key, name, datatype, value, index }: CustomField): ShownField {
  return {
    key,
    name,
    value: wireValue(datatype, value, index),
    ...(index !== undefined && { index }),
    text: shownValue(datatype, value, index)?.text ?? null,
  };
}

export function bookFields(book: Book): BookFields {
  const rating = wireValue("rating", book.rating);
  const published = book.published === undefined ? null : wireValue("datetime", book.published);
  return {
    id: book.id,
    uuid: book.uuid,
    title: book.title,
    authors: book.authors,
    formats: book.formats,
    series: book.series ?? null,
    tags: book.tags,
    rating: typeof rating === "number" ? rating : null,
    identifiers: book.identifiers,
    languages: book.languages,
    publisher: book.publisher ?? null,
    published: typeof published === "string" ? published : null,
    lastModified: book.lastModified,
    // Long-text columns are text from outside the Library: only longTextsOf shows them, to be fenced (#472).
    customFields: book.customFields.filter((field) => isShown(field.datatype)).map((field) => shownField(field)),
  };
}

/** The Book's long text, each cut past the cap with `link`, the Book's web UI page, in its mark. */
export function longTextsOf(book: Book, view: LongTextView): LongTexts {
  const columns = book.customFields.flatMap(({ key, name, datatype, value, interpretAs = "html" }) =>
    datatype === "comments"
      ? [{ key, name, text: typeof value === "string" ? shownLongText(value, interpretAs, view) : null }]
      : [],
  );
  return { comments: shownLongText(book.comments ?? "", "html", view), columns };
}

/** What an empty Field shows, so the model never reads "undefined" or a blank. */
export const DASH = "—";

/** A value after its label: its words on one line, or the dash when it has none. */
function orDash(text: string | null): string {
  const one = text === null ? "" : oneLine(text);
  return one === "" ? DASH : one;
}

/** A standard Field's value, by the display table row of its Calibre datatype (#429). */
const standardValue = (datatype: CalibreDatatype, value: FieldValue, index?: number): string =>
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

/** A long text under its label: the fenced text on the lines after it, or a dash on the label's line. */
const longTextLines = (label: string, text: string | null, fence: UntrustedFence): string[] =>
  text === null ? [`${label} ${DASH}`] : [label, fence.wrap(text)];

/**
 * The Book's long text, last in calibre_get_book's text: the fence legend when any is there, each
 * long-text column, then the Comments under their label (#443, row 9).
 */
export function longTextsLines(texts: LongTexts, fence: UntrustedFence): string[] {
  const { comments, columns } = texts;
  const any = comments !== null || columns.some((column) => column.text !== null);
  return [
    ...(any ? [UNTRUSTED_FENCE_LEGEND] : []),
    ...columns.flatMap(({ key, name, text }) => longTextLines(`${oneLine(name)} (${key}):`, text, fence)),
    ...longTextLines("Comments (the Book's description):", comments, fence),
  ];
}

export function describeBookNotFound(error: BookNotFound): string {
  return (
    `Library ${error.libraryId} has no Book with id ${oneLine(error.id)}. Find the Book with calibre_find_books ` +
    "(by title, author or tag) and pass the book_id it gives. If the Book may be in another Library, pass library_id " +
    "as one of the Library IDs calibre_list_libraries gives."
  );
}
