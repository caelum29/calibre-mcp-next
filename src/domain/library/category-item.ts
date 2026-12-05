// Category items (GLOSSARY): Calibre's exact search for one item of a Category Field, and the names a
// Book carries in that Field. Calibre keeps one item per name regardless of case, so a write to some
// Books takes the item's Library spelling, found through this query (ADR-0039, #284). Pure.
import type { BookSnapshot, FieldValue } from "../book/book.js";

/** A Category Field whose items Calibre keeps one per name in any case: a custom column by its `#` key. */
export type CategoryField = "tags" | "series" | "publisher" | "authors" | `#${string}`;

/** A value inside Calibre's double quotes: its tokenizer reads `\\` as `\` and `\"` as `"`. */
const quotable = (value: string): string => value.replaceAll("\\", String.raw`\\`).replaceAll('"', String.raw`\"`);

/** The name as a regex of itself, every regex character escaped. */
const literalRegex = (name: string): string => name.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);

/** A Field Calibre searches exactly by an item's name: a Category Field, or languages and formats (#182). */
export type ExactSearchField = CategoryField | "languages" | "formats";

/** One Category item by its Field and its name in any case. */
export interface CategoryItemRef {
  field: CategoryField;
  name: string;
}

/** A Category value a write sends in the Library's spelling instead of the case asked for (ADR-0039). */
export interface LibrarySpelling {
  /** The Field by its Calibre name (`series`, `#shelf`). */
  field: CategoryField;
  /** The value as the call gave it. */
  asked: string;
  /** The value as the Library already spells it, which is written. */
  written: string;
}

/**
 * Calibre's exact, case-insensitive search for the Books that carry `name` in `field`:
 * `<field>:"=<name>"`, or for a name that starts with `.`, which Calibre reads after `=` as a
 * hierarchy (`tags:"=.python"` finds every `python.*` tag), an anchored regex of it (ADR-0039). Category
 * browsing (#182) also searches languages (by name, `languages:"=Russian"`) and formats this way.
 */
export function categoryItemQuery(field: ExactSearchField, name: string): string {
  const match = name.startsWith(".") ? `~^${literalRegex(name)}$` : `=${name}`;
  return `${field}:"${quotable(match)}"`;
}

/** A custom column value as the names it holds: a text or series column holds one, a multiple one several. */
export function columnItemNames(value: FieldValue | undefined): string[] {
  if (typeof value === "string") return [value];
  return Array.isArray(value) ? value : [];
}

/** The names `book` carries in `field`: none when it has no value there. */
export function itemNamesOf(book: BookSnapshot, field: CategoryField): string[] {
  switch (field) {
    case "tags":
      return book.tags;
    case "authors":
      return book.authors;
    case "series":
      return book.series ? [book.series.name] : [];
    case "publisher":
      return book.publisher === undefined ? [] : [book.publisher];
    default:
      return columnItemNames(book.customFields.find((column) => column.key === field)?.value);
  }
}

/** Calibre's search for the Books that carry `item`, limited to the ones `query` finds when given (#240). */
export function carriersQuery(item: CategoryItemRef, query?: string): string {
  const carriers = categoryItemQuery(item.field, item.name);
  return query === undefined ? carriers : `${carriers} and (${query})`;
}

/** The built-in Categories Calibre searches by an item's name: the others it does not, or not exactly. */
const BY_NAME = ["tags", "authors", "series", "publisher", "languages", "formats"] as const;

/** A custom column by its lookup name: `#` and at least one more character. */
const isColumn = (category: string): category is `#${string}` => category.startsWith("#") && category.length > 1;

/** One of {@link BY_NAME}. */
const byName = (category: string): category is (typeof BY_NAME)[number] => BY_NAME.some((key) => key === category);

/** A rating item's name: whole stars, then a half star when the column allows half stars. */
const STARS = /^★*⯨?$/u;

/**
 * The number of stars a rating item names (`★★★⯨` is 3.5); undefined for any other name. Calibre's
 * search cannot parse stars (`rating:"=★★★★"` is a 500), only their number (#177 recording).
 */
function starsOf(name: string): string | undefined {
  if (name === "" || !STARS.test(name)) return undefined;
  const whole = name.replaceAll("⯨", "").length;
  return String(name.endsWith("⯨") ? whole + 0.5 : whole);
}

/**
 * The calibre_find_books query that finds exactly the Books of one item of a Category as Category
 * browsing lists it (#182), by the Category's lookup name; null for a Category Calibre has no exact
 * search for by item name (a user Category, saved searches, identifiers). A rating item, built in or a
 * custom column's, is searched by its number of stars.
 */
export function browsedItemQuery(category: string, name: string): string | null {
  const field = byName(category) || isColumn(category) ? category : undefined;
  const stars = category === "rating" || field?.startsWith("#") ? starsOf(name) : undefined;
  if (stars !== undefined) return `${category}:"=${stars}"`;
  // a rating item not named in stars, a user Category, saved searches, identifiers: no exact search
  return field === undefined ? null : categoryItemQuery(field, name);
}
