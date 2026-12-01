// Category items (GLOSSARY): Calibre's exact search for one item of a Category Field, and the names a
// Book carries in that Field. Calibre keeps one item per name regardless of case, so a write to some
// Books takes the item's Library spelling, found through this query (ADR-0039, #284). Pure.
import type { BookSnapshot } from "../book/book.js";

/** A Category Field whose items Calibre keeps one per name in any case: a custom column by its `#` key. */
export type CategoryField = "tags" | "series" | "publisher" | "authors" | `#${string}`;

/**
 * Calibre's exact, case-insensitive search for the Books that carry `name` in `field`:
 * `<field>:"=<name>"`, or for a name that starts with `.`, which Calibre reads after `=` as a
 * hierarchy, an anchored regex of it (ADR-0039).
 */
export function categoryItemQuery(field: CategoryField, name: string): string {
  throw new Error(`not implemented: categoryItemQuery ${field} ${name}`);
}

/** The names `book` carries in `field`: none when it has no value there. */
export function itemNamesOf(book: BookSnapshot, field: CategoryField): string[] {
  throw new Error(`not implemented: itemNamesOf ${book.id} ${field}`);
}
