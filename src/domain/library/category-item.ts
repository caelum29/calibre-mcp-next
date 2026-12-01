// Category items (GLOSSARY): Calibre's exact search for one item of a Category Field, and the names a
// Book carries in that Field. Calibre keeps one item per name regardless of case, so a write to some
// Books takes the item's Library spelling, found through this query (ADR-0039, #284). Pure.
import type { BookSnapshot } from "../book/book.js";

/** A Category Field whose items Calibre keeps one per name in any case: a custom column by its `#` key. */
export type CategoryField = "tags" | "series" | "publisher" | "authors" | `#${string}`;

/** A value inside Calibre's double quotes: its tokenizer reads `\\` as `\` and `\"` as `"`. */
const quotable = (value: string): string => value.replaceAll("\\", String.raw`\\`).replaceAll('"', String.raw`\"`);

/** The name as a regex of itself, every regex character escaped. */
const literalRegex = (name: string): string => name.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);

/** One Category item by its Field and its name in any case. */
export interface CategoryItemRef {
  field: CategoryField;
  name: string;
}

/**
 * Calibre's exact, case-insensitive search for the Books that carry `name` in `field`:
 * `<field>:"=<name>"`, or for a name that starts with `.`, which Calibre reads after `=` as a
 * hierarchy (`tags:"=.python"` finds every `python.*` tag), an anchored regex of it (ADR-0039).
 */
export function categoryItemQuery(field: CategoryField, name: string): string {
  const match = name.startsWith(".") ? `~^${literalRegex(name)}$` : `=${name}`;
  return `${field}:"${quotable(match)}"`;
}

/** A custom column's value as the names it holds: a text or series column holds one, a multiple one several. */
function columnNames(value: unknown): string[] {
  if (typeof value === "string") return [value];
  return Array.isArray(value) ? value.filter((name): name is string => typeof name === "string") : [];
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
      return columnNames(book.customFields.find((column) => column.key === field)?.value);
  }
}
