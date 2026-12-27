// One Book's details, as `calibre_get_book` reports them. Pure: the use-case in app/get-book.ts
// gathers the facts. The tool maps it to its structuredContent.
import { isLongValue, type FenceLongValue } from "../book-text/long-value.js";
import { UNTRUSTED_FENCE_LEGEND, type UntrustedFence } from "../book-text/untrusted-fence.js";
import type { Book, CustomField, FieldValue } from "./book.js";
import {
  holdsLongValue,
  isShown,
  mapOutsideText,
  shownValue,
  wireValue,
  type CalibreDatatype,
} from "./field-display.js";
import { shownLongText, type LongTextView } from "./long-text.js";
import { oneLine } from "../kernel/one-line.js";

/**
 * A custom-column Field as the tool shows it, by the display table (#429): the value a structured
 * result carries, a series-like column's `index`, and its words, null when it is empty.
 */
export type ShownField = {
  key: string;
  name: string;
  datatype: string;
  value: FieldValue;
  index?: number;
  text: string | null;
};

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
    datatype,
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

/** The Book's long text, each cut past `view`'s limit. */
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

/** A Field's value as its line reads it: Calibre's datatype for it, its value and a series' number. */
interface LineValue {
  datatype: string;
  value: FieldValue;
  index?: number | undefined;
}

/**
 * A Field's value by the display table row of its datatype (#429). With `fenceLong`, each long value
 * from outside the Library is fenced on its own: the fence has lines of its own, so only the value goes on one line.
 */
function valueText({ datatype, value, index }: LineValue, fenceLong?: FenceLongValue): string {
  if (fenceLong === undefined || !holdsLongValue(datatype, value)) {
    return orDash(shownValue(datatype, value, index)?.text ?? null);
  }
  const fenced = mapOutsideText(datatype, value, (text) => fenceLong(text, oneLine(text)));
  return shownValue(datatype, fenced, index)?.text ?? DASH;
}

/** A standard Field that never holds text from outside the Library, by the display table. */
const plainValue = (datatype: CalibreDatatype, value: FieldValue): string => valueText({ datatype, value });

/** The identifiers as `scheme:value`, a long value fenced without its scheme. */
function identifiersText(identifiers: Record<string, string>, fenceLong?: FenceLongValue): string {
  const entries = Object.entries(identifiers);
  if (fenceLong === undefined || !entries.some(([, value]) => isLongValue(value))) {
    const joined = entries.map(([scheme, value]) => `${scheme}:${value}`);
    return plainValue("text", joined);
  }
  return entries.map(([scheme, value]) => `${oneLine(scheme)}:${fenceLong(value, oneLine(value))}`).join(", ");
}

function fieldLines(book: BookFields, fenceLong?: FenceLongValue): string[] {
  const text = (value: FieldValue): string => valueText({ datatype: "text", value }, fenceLong);
  const series: LineValue = { datatype: "series", value: book.series?.name ?? null, index: book.series?.index };
  return [
    `Authors: ${text(book.authors)}`,
    `Formats: ${plainValue("text", book.formats)}`,
    `Series: ${valueText(series, fenceLong)}`,
    `Tags: ${text(book.tags)}`,
    `Rating: ${plainValue("rating", book.rating)}`,
    `Publisher: ${text(book.publisher)}`,
    `Published: ${plainValue("datetime", book.published)}`,
    `Languages: ${plainValue("text", book.languages)}`,
    `Identifiers: ${identifiersText(book.identifiers, fenceLong)}`,
    ...book.customFields.map((field) => {
      const shown = holdsLongValue(field.datatype, field.value) ? valueText(field, fenceLong) : orDash(field.text);
      return `${oneLine(field.name)} (${field.key}): ${shown}`;
    }),
  ];
}

/**
 * The Book as text: a heading line, one line per Field, then its uuid, last change and web UI link.
 * With `fenceLong`, a long value from outside the Library is fenced; the Book card shows it bare.
 */
export function formatBookDetails(details: BookDetails, fenceLong?: FenceLongValue): string {
  const { book } = details;
  const title = oneLine(book.title);
  return [
    `Book ${book.id} in Library ${details.libraryId}: ${fenceLong === undefined ? title : fenceLong(book.title, title)}`,
    ...fieldLines(book, fenceLong),
    `UUID: ${book.uuid}`,
    `Last modified: ${book.lastModified}`,
    `Open in Calibre: ${details.link}`,
  ].join("\n");
}

/** What the Comments stand under in a Book's text. */
export const COMMENTS_LABEL = "Comments (the Book's description):";

/** A long text under its label: the fenced text on the lines after it, or a dash on the label's line. */
const longTextLines = (label: string, text: string | null, fence: UntrustedFence): string[] =>
  text === null ? [`${label} ${DASH}`] : [label, fence.wrap(text)];

/**
 * The Book's long text, last in calibre_get_book's text: the fence legend when any is there, each
 * long-text column, then the Comments under their label (#443, row 9). `fencedAbove`: a long short
 * value of the result is fenced already, which needs the legend too (#630).
 */
export function longTextsLines(texts: LongTexts, fence: UntrustedFence, fencedAbove = false): string[] {
  const { comments, columns } = texts;
  const any = fencedAbove || comments !== null || columns.some((column) => column.text !== null);
  return [
    ...(any ? [UNTRUSTED_FENCE_LEGEND] : []),
    ...columns.flatMap(({ key, name, text }) => longTextLines(`${oneLine(name)} (${key}):`, text, fence)),
    ...longTextLines(COMMENTS_LABEL, comments, fence),
  ];
}

export function describeBookNotFound(error: BookNotFound): string {
  return (
    `Library ${error.libraryId} has no Book with id ${oneLine(error.id)}. Find the Book with calibre_find_books ` +
    "(by title, author or tag) and pass the book_id it gives. If the Book may be in another Library, pass library_id " +
    "as one of the Library IDs calibre_list_libraries gives."
  );
}
