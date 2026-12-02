// The Library spelling of calibre_update_books' values (ADR-0039, #284): each Category value of a
// change (tags, authors, series, publisher, text or series custom columns) is written as the Library
// already spells it, so a change to some Books renames no item on the others. Which values need it,
// the spelling the Selection's own Books give, and the change with each spelling in place. Pure.
import type { BookSnapshot, CustomField } from "../book/book.js";
import { ok, type Result } from "../kernel/result.js";
import {
  columnItemNames,
  itemNamesOf,
  type CategoryField,
  type CategoryItemRef,
  type LibrarySpelling,
} from "../library/category-item.js";
import { fieldChangesOf, type CustomValue, type FieldEdits, type InvalidInput } from "./book-update.js";
import type { BulkChange, BulkFieldEdits } from "./bulk-update.js";
import { sameItemName } from "./field-values.js";

/** Custom column datatypes Calibre keeps one item per name in any case; an enumeration keeps its case. */
const SPELLED_DATATYPES: ReadonlySet<string> = new Set(["text", "series"]);

/** Each name as an item of `field`. */
const refs = (field: CategoryField, names: readonly string[]): CategoryItemRef[] =>
  // An empty value clears the Field: there is no item to spell.
  names.flatMap((name) => (name === "" ? [] : [{ field, name }]));

/** Whether a key names a custom column, as Calibre's lookup names start with `#`. */
const isColumnKey = (key: string): key is `#${string}` => key.startsWith("#");

/** Each tag the change writes: added, the `to` of a rename, a replaced list's. */
const tagsOf = (change: BulkChange): string[] => [
  ...change.addTags,
  ...change.renameTags.map(({ to }) => to),
  ...(change.replaceTags ?? []),
];

/** Each value of a text or series custom column the change sets. */
function customRefs(edits: BulkFieldEdits["customFields"], columns: readonly CustomField[]): CategoryItemRef[] {
  return Object.entries(edits ?? {}).flatMap(([key, value]) => {
    const column = columns.find((c) => c.key === key);
    const spelled = column !== undefined && isColumnKey(key) && SPELLED_DATATYPES.has(column.datatype);
    return spelled ? refs(key, columnItemNames(value)) : [];
  });
}

const sameRef = (a: CategoryItemRef, b: CategoryItemRef): boolean => a.field === b.field && a.name === b.name;

/**
 * Each Category value the change writes on `books`, once, tags first and then the Fields in Calibre's
 * order; or why a custom column cannot be written, checked before any value costs a search.
 */
export function valuesToSpell(
  books: readonly BookSnapshot[],
  change: BulkChange,
): Result<CategoryItemRef[], InvalidInput> {
  // Every Book of a Library has the same custom columns, so the first one's are the Library's.
  const columns = books[0]?.customFields ?? [];
  const fields = change.fields ?? {};
  const checked = fieldChangesOf(columns, fields);
  if (!checked.ok) return checked;
  const all = [
    ...refs("tags", tagsOf(change)),
    ...refs("authors", fields.authors ?? []),
    ...refs("series", fields.series === undefined ? [] : [fields.series]),
    ...refs("publisher", fields.publisher === undefined ? [] : [fields.publisher]),
    ...customRefs(fields.customFields, columns),
  ];
  return ok(all.filter((ref, at) => all.findIndex((other) => sameRef(ref, other)) === at));
}

/** Each Category value one Book's Field edits write, or why a custom column cannot be written. */
export function editValuesToSpell(
  _columns: readonly CustomField[],
  _edits: FieldEdits,
): Result<CategoryItemRef[], InvalidInput> {
  throw new Error("not implemented");
}

/** One Book's Field edits with each Category value in the Library's spelling, as `spellings` give it. */
export function editsInLibrarySpelling(_edits: FieldEdits, _spellings: readonly LibrarySpelling[]): FieldEdits {
  throw new Error("not implemented");
}

/** The spelling a Book of the Selection gives the value, or undefined when none carries it. */
export const selectionSpelling = (
  books: readonly BookSnapshot[],
  { field, name }: CategoryItemRef,
): string | undefined => books.flatMap((book) => itemNamesOf(book, field)).find((own) => sameItemName(own, name));

/** Each spelling that differs from the value asked for: what a Preview names (ADR-0039). */
export const differingSpellings = (spellings: readonly LibrarySpelling[]): LibrarySpelling[] =>
  spellings.filter(({ asked, written }) => asked !== written);

/** A custom column value with each of its names spelled. */
function spellValue(value: CustomValue, spell: (name: string) => string): CustomValue {
  if (typeof value === "string") return spell(value);
  return Array.isArray(value) ? value.map(spell) : value;
}

/** The Fields with each Category value spelled; a Field the call does not set stays absent. */
function spelledFields(
  fields: BulkFieldEdits,
  spell: (field: CategoryField) => (name: string) => string,
): BulkFieldEdits {
  const { authors, series, publisher, customFields } = fields;
  return {
    ...fields,
    ...(authors !== undefined && { authors: authors.map(spell("authors")) }),
    ...(series !== undefined && { series: spell("series")(series) }),
    ...(publisher !== undefined && { publisher: spell("publisher")(publisher) }),
    ...(customFields !== undefined && {
      customFields: Object.fromEntries(
        Object.entries(customFields).map(([key, value]) => [
          key,
          isColumnKey(key) ? spellValue(value, spell(key)) : value,
        ]),
      ),
    }),
  };
}

/** The change with each value of {@link valuesToSpell} in the Library's spelling, as `spellings` give it. */
export function inLibrarySpelling(change: BulkChange, spellings: readonly LibrarySpelling[]): BulkChange {
  const spell =
    (field: CategoryField) =>
    (name: string): string =>
      spellings.find((s) => s.field === field && s.asked === name)?.written ?? name;
  const tag = spell("tags");
  return {
    renameTags: change.renameTags.map(({ from, to }) => ({ from, to: tag(to) })),
    addTags: change.addTags.map(tag),
    removeTags: change.removeTags,
    ...(change.replaceTags !== undefined && { replaceTags: change.replaceTags.map(tag) }),
    ...(change.fields !== undefined && { fields: spelledFields(change.fields, spell) }),
  };
}
