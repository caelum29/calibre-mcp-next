// How FakeContentServer finds and changes Category items (#240): the two search shapes this server
// builds for an item (its exact search, alone or with a query), a rename or remove as Calibre's `items`
// command applies it (cmd_items.py and Cache.rename_items, v9.19.0; a split through set_field, #370), and
// the change of case a set-fields value makes (#245, #290): one item per name in any case, for every
// Category Field.
import { isDeepStrictEqual } from "node:util";
import type { Book } from "../../src/domain/book/book.js";
import { categoryItemQuery, type CategoryField } from "../../src/domain/library/category-item.js";
import type { CategoryItemChange } from "../../src/domain/write/category-item-change.js";
import { sameItemName } from "../../src/domain/write/field-values.js";

const BUILT_IN = ["tags", "series", "publisher", "authors"] as const;

/** A book's value in a Field as the names it holds. */
function namesOf(book: Book, field: CategoryField): string[] {
  if (field === "tags" || field === "authors") return book[field];
  if (field === "series") return book.series ? [book.series.name] : [];
  if (field === "publisher") return book.publisher === undefined ? [] : [book.publisher];
  const value = book.customFields.find(({ key }) => key === field)?.value;
  return typeof value === "string" ? [value] : Array.isArray(value) ? value : [];
}

/** The custom columns whose values are Category items, as the domain's `itemColumns` has them. */
const ITEM_DATATYPES = new Set(["text", "series"]);

const fieldsOf = (book: Book): CategoryField[] => [
  ...BUILT_IN,
  ...book.customFields.flatMap(({ key, datatype }) =>
    key.startsWith("#") && ITEM_DATATYPES.has(datatype) ? [`#${key.slice(1)}` as const] : [],
  ),
];

/** The ids of the Books whose own item an exact item search names, in any case. */
function carriers(books: readonly Book[], query: string): number[] {
  const asked = query.toLowerCase();
  const carries = (book: Book): boolean =>
    fieldsOf(book).some((field) =>
      namesOf(book, field).some((name) => categoryItemQuery(field, name).toLowerCase() === asked),
    );
  return books.flatMap((book) => (carries(book) ? [book.id] : []));
}

/** An item search joined to a query, as carriersQuery writes it. */
const LIMITED = /^(.+?) and \((.*)\)$/;

/** The ids an item search of this server finds; `search` answers the query it is joined to. */
export function itemSearch(books: readonly Book[], query: string, search: (query: string) => number[]): number[] {
  const [, item, limit] = LIMITED.exec(query) ?? [];
  if (item === undefined || limit === undefined) return carriers(books, query);
  const found = new Set(search(limit));
  return carriers(books, item).filter((id) => found.has(id));
}

/** `book` with `names` as its value in `field`: the same object when it holds them already (#363). */
function withNames(book: Book, field: CategoryField, names: string[]): Book {
  // a rename to its own name reaches every carrier, so a clone of each made bulk writes quadratic
  if (isDeepStrictEqual(namesOf(book, field), names)) return book;
  const next = structuredClone(book);
  const [name] = names;
  if (field === "tags" || field === "authors") next[field] = names;
  else if (field === "series") {
    if (name === undefined) delete next.series;
    else next.series = { name, index: book.series?.index ?? 1 };
  } else if (field === "publisher") {
    if (name === undefined) delete next.publisher;
    else next.publisher = name;
  } else {
    const column = next.customFields.find(({ key }) => key === field);
    if (column) column.value = Array.isArray(column.value) ? names : (name ?? null);
  }
  return next;
}

/**
 * The Books after `change`, and how many it changed: the carriers among `limit` (all when undefined). A
 * change of case reaches every carrier. Undefined when no Book carries the item.
 */
export function changeItem(
  books: readonly Book[],
  change: CategoryItemChange,
  limit: readonly number[] | undefined,
): { books: Book[]; changed: number } | undefined {
  const { field, item, newName } = change;
  const all = carriers(books, categoryItemQuery(field, item));
  if (all.length === 0) return undefined;
  const limited = limit === undefined ? all : all.filter((id) => limit.includes(id));
  const reached = new Set(newName !== undefined && sameItemName(item, newName) ? all : limited);
  // A merge keeps the other item's spelling: Romance to history gives History (#240 recording).
  const merged = books
    .flatMap((book) => namesOf(book, field))
    .find((name) => newName !== undefined && sameItemName(name, newName) && !sameItemName(name, item));
  const written = merged ?? newName;
  // a search that leaves other authors' carriers makes Calibre write the reached Books through set_field
  // (#370, recorded on 9.20.0 for authors only)
  const split = field === "authors" && reached.size < all.length;
  // ManyToManyTable.rename_item: the new name takes the old one's place, and its own place is dropped (#360);
  // set_field keeps the first of the two instead (#370)
  const renamed = (names: string[]): string[] => {
    const next = names.flatMap((name) => {
      if (sameItemName(name, item)) return written === undefined ? [] : [written];
      return !split && written !== undefined && sameItemName(name, written) ? [] : [name];
    });
    // a value that names the item twice keeps it once
    return next.filter((name, at) => next.findIndex((other) => sameItemName(other, name)) === at);
  };
  return {
    books: books.map((book) => (reached.has(book.id) ? withNames(book, field, renamed(namesOf(book, field))) : book)),
    changed: limited.length,
  };
}

/** Whether `names` has `item` at most once and in this very spelling, so a rename to itself changes nothing. */
function holdsAsSpelled(names: readonly string[], item: string): boolean {
  const held = names.filter((name) => sameItemName(name, item));
  return held.length === 0 || (held.length === 1 && held[0] === item);
}

/**
 * The Books after set-fields stored `written`: each item it names in one of `fields` is respelled on every
 * Book that carries it in another case, as a rename to its own name does (#245 and #290 recordings).
 */
export function respellItems(books: readonly Book[], written: Book, fields: readonly string[]): readonly Book[] {
  const named = fieldsOf(written).filter((field) => fields.includes(field));
  const items = named.flatMap((field) => namesOf(written, field).map((item) => ({ field, item })));
  return items.reduce<readonly Book[]>((all, { field, item }) => {
    // most writes respell nothing, and looking for carriers is the costly part on a large Library (#363)
    if (all.every((book) => holdsAsSpelled(namesOf(book, field), item))) return all;
    // a rename to its own name finds every carrier in any case and leaves the new spelling on each
    return changeItem(all, { action: "rename", field, item, newName: item }, undefined)?.books ?? all;
  }, books);
}
