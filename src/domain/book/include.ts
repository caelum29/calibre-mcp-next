// The `include` of a Book search (GLOSSARY: Book line, ADR-0050): which Fields each Book line shows,
// standard ones and the Library's custom columns, by Calibre lookup name, how a call's text names
// them, and why one is refused. Pure.
import type { CustomColumn } from "../library/custom-column.js";
import { oneLine } from "../kernel/one-line.js";
import { err, ok, type Result } from "../kernel/result.js";
import { COMMENTS_FIELD } from "./comments-excerpt.js";
import { isShown } from "./field-display.js";
import { STANDARD_FIELDS } from "./standard-fields.js";

/**
 * The Fields a Book line can add: those the Book summaries read gives and the line does not show
 * already, then the Comments, which show as an excerpt under the list (#680).
 */
const INCLUDABLE: readonly string[] = [
  ...STANDARD_FIELDS.filter((field) => field.shows !== undefined && field.inBookLine !== true).map(
    (field) => field.key,
  ),
  COMMENTS_FIELD,
];

/** A custom column's lookup name; whether the Library has it is checked by refusedColumn. */
const isColumnName = (name: string): boolean => name.startsWith("#") && name.length > 1;

/** A page stays inside the result budget with this many Fields on each of its lines. */
export const MAX_INCLUDED_FIELDS = 3;

// The Book line shows them already, so naming one asks for nothing more.
const IN_EVERY_LINE: ReadonlySet<string> = new Set(["title", "authors"]);

// Fields that are a list per Book or no text at all: they come from calibre_get_book.
const NEVER_IN_LINE: ReadonlySet<string> = new Set(["identifiers", "formats", "size", "cover"]);

/**
 * An `include` in its parsed form, as a Cursor keeps and compares it: lower-case names,
 * comma-separated, each once, without `title` and `authors`. Empty when it names no Field.
 */
export type BookInclude = string;

/** An `include` that names a custom column this Library does not have, or one that holds long text. */
export type InvalidIncludedColumn =
  | { code: "invalid_input"; reason: "long_text_column"; include: string; name: string }
  | { code: "invalid_input"; reason: "unknown_column"; include: string; name: string; columns: string[] };

/** An `include` the parser refuses before any request. */
export type MalformedInclude =
  | { code: "invalid_input"; reason: "empty_name" | "too_many_included"; include: string }
  | { code: "invalid_input"; reason: "not_in_line" | "not_includable"; include: string; name: string };

/** An `include` the server refuses: by its text alone, or by the Library's custom columns. */
export type InvalidInclude = MalformedInclude | InvalidIncludedColumn;

/** The Fields an `include` parameter names, in the order it names them. */
export function parseInclude(text: string): Result<BookInclude, MalformedInclude> {
  const refused = { code: "invalid_input", include: text } as const;
  const written = text.split(",").map((name) => name.trim().toLowerCase());
  if (written.includes("")) return err({ ...refused, reason: "empty_name" });
  const names = [...new Set(written)].filter((name) => !IN_EVERY_LINE.has(name));
  const name = names.find((n) => !INCLUDABLE.includes(n) && !isColumnName(n));
  if (name !== undefined) {
    return err({ ...refused, reason: NEVER_IN_LINE.has(name) ? "not_in_line" : "not_includable", name });
  }
  if (names.length > MAX_INCLUDED_FIELDS) return err({ ...refused, reason: "too_many_included" });
  return ok(names.join(","));
}

/** The lookup names a parsed include holds, in its order. */
export function includedNames(include: BookInclude | undefined): string[] {
  return include === undefined || include === "" ? [] : include.split(",");
}

/** Whether a parsed include shows each Book's Comments excerpt. */
export const showsComments = (include: BookInclude | undefined): boolean =>
  includedNames(include).includes(COMMENTS_FIELD);

/** The custom columns a parsed include names, which only the Library can confirm. */
export function includedColumns(include: BookInclude | undefined): string[] {
  return includedNames(include).filter(isColumnName);
}

/**
 * Why a Book line cannot show one of the `named` custom columns, given the Library's `columns`;
 * null when it can show them all. `text` is the include as the call wrote it.
 */
export function refusedColumn(
  text: string,
  named: readonly string[],
  columns: readonly CustomColumn[],
): InvalidIncludedColumn | null {
  const shown = columns.flatMap((column) => (isShown(column.datatype) ? [column.key] : []));
  const name = named.find((n) => !shown.includes(n));
  if (name === undefined) return null;
  const refused = { code: "invalid_input", include: text, name } as const;
  return columns.some((column) => column.key === name)
    ? { ...refused, reason: "long_text_column" }
    : { ...refused, reason: "unknown_column", columns: shown };
}

// ADR-0050: the one line only the text carries, listed in ADR-0010's table; a client that shows
// structuredContent reads the parameter's description instead.
const NUDGE = `For a Field of each of these Books, pass include with up to ${MAX_INCLUDED_FIELDS} Fields (e.g. "rating,tags" or "series,pubdate") instead of calling calibre_get_book per Book.`;

/**
 * The line that tells a page of Books `include` exists. None for fewer than two Books, where there is
 * no call per Book to save, and none when the call passed `include` or its Cursor carries one.
 */
export function includeNudge(
  page: { books: readonly unknown[]; include?: BookInclude },
  includePassed: boolean,
): string[] {
  return page.books.length < 2 || includePassed || page.include !== undefined ? [] : [NUDGE];
}

const validText = (columns: readonly string[] = []): string =>
  `Valid names: ${[...INCLUDABLE, ...columns].join(", ")}.`;

/** The valid names of one Library: the standard Fields, then its custom columns a Book line can show. */
function validInLibrary(columns: readonly string[]): string {
  return columns.length === 0
    ? `${validText()} This Library has no custom column a Book line can show.`
    : validText(columns);
}

/** What the model reads when calibre_find_books refused an `include`: why, and how to write one. */
export function describeInvalidInclude(error: InvalidInclude): string {
  const written = `The include "${oneLine(error.include)}"`;
  switch (error.reason) {
    case "empty_name":
      return `${written} has an empty name. Write Calibre lookup names separated by commas, e.g. "rating,tags". ${validText()}`;
    case "too_many_included":
      return `${written} names more than ${MAX_INCLUDED_FIELDS} Fields. Keep the ${MAX_INCLUDED_FIELDS} that matter most, e.g. "rating,tags,series".`;
    case "not_in_line":
      return `${written} names ${error.name}, which a Book line does not show. Take it out: calibre_get_book gives it for one Book.`;
    case "not_includable":
      return `${written} names ${oneLine(error.name)}, which is not a Field include takes. ${validText()}`;
    case "long_text_column":
      return `${written} names ${oneLine(error.name)}, a long text column, which a Book line does not show. Take it out: calibre_get_book gives it for one Book.`;
    case "unknown_column":
      return `${written} names ${oneLine(error.name)}, which is not a custom column of this Library. ${validInLibrary(error.columns)}`;
  }
}
