// One change of a Category item on every Book that carries it (#240, ADR-0037): the checks a call
// passes, the Fields it can name, and the canonical form its Confirmation binds. Pure.
import type { CustomField } from "../book/book.js";
import type { CalibreDatatype } from "../book/field-display.js";
import { err, ok, type Result } from "../kernel/result.js";
import type { CategoryField } from "../library/category-item.js";

/** What a Category item tool does to its item. */
export type ItemAction = "rename" | "remove";

/** What a call names, before any check. */
export interface ItemChangeCall {
  action: ItemAction;
  /** Calibre's lookup name of the Field (`tags`, `#genre`). */
  field: string;
  /** The item's name, in any case. */
  item: string;
  /** The new name of a rename. */
  newName?: string | undefined;
  /** A Calibre search that limits the change to the Books it finds. */
  query?: string | undefined;
}

/** One change as Calibre's `items` command takes it, every name as it is to be written. */
export interface CategoryItemChange {
  action: ItemAction;
  field: CategoryField;
  item: string;
  newName?: string;
  query?: string;
}

/** A call that passed the checks no Library is needed for; its Field may still be one it cannot name. */
export type ItemChangePlan = ItemChangeCall;

/** Why a call is refused before anything is written. */
export type ItemChangeInvalid =
  | { code: "invalid_input"; reason: "empty_item" | "empty_new_name" }
  | { code: "invalid_input"; reason: "separator_in_new_name"; field: string; newName: string; separator: string }
  /** `supported` names the Fields of the Library that take the call. */
  | { code: "invalid_input"; reason: "unsupported_field"; field: string; supported: string[] };

/** The built-in Fields an item can be changed in (ADR-0037); authors only by a rename (#276). */
const BUILT_IN_FIELDS = ["tags", "series", "publisher", "authors"] as const;

type BuiltInField = (typeof BUILT_IN_FIELDS)[number];

/** The built-in Fields `action` takes: Calibre refuses to remove an author ("rename them instead"). */
const builtInFields = (action: ItemAction): readonly BuiltInField[] =>
  action === "remove" ? BUILT_IN_FIELDS.filter((name) => name !== "authors") : BUILT_IN_FIELDS;

/** What separates the values of a built-in Field, which Calibre would split a new name on. */
const separatorOf = (field: BuiltInField): string | undefined => {
  if (field === "tags") return ",";
  return field === "authors" ? "&" : undefined;
};

/** The plan of `call`, or why it is refused. */
export function planItemChange(call: ItemChangeCall): Result<ItemChangePlan, ItemChangeInvalid> {
  const { action } = call;
  const item = call.item.trim();
  const newName = call.newName?.trim();
  const query = call.query?.trim();
  if (item === "") return err({ code: "invalid_input", reason: "empty_item" });
  // A rename to nothing would be a remove: calibre_remove_category_item names it as such.
  if (action === "rename" && !newName) return err({ code: "invalid_input", reason: "empty_new_name" });
  return ok({
    action,
    // Calibre's lookup names are lower-case.
    field: call.field.trim().toLowerCase(),
    item,
    ...(newName && { newName }),
    ...(query && { query }),
  });
}

/** The custom column datatypes whose values are Category items. */
const ITEM_DATATYPES: ReadonlySet<CalibreDatatype> = new Set(["text", "series"]);

/** The custom columns whose values are Category items Calibre's `items` changes. */
const itemColumns = (columns: readonly CustomField[]): (CustomField & { key: `#${string}` })[] =>
  columns.filter(
    (column): column is CustomField & { key: `#${string}` } =>
      column.key.startsWith("#") && ITEM_DATATYPES.has(column.datatype),
  );

/** The Field of `plan` as one the Library's `columns` allow, or why it is refused. */
export function supportedField(
  plan: ItemChangePlan,
  columns: readonly CustomField[],
): Result<CategoryField, ItemChangeInvalid> {
  const builtIns = builtInFields(plan.action);
  const builtIn = builtIns.find((name) => name === plan.field);
  const own = itemColumns(columns);
  const column = own.find(({ key }) => key === plan.field);
  const field = builtIn ?? column?.key;
  if (field === undefined) {
    const supported = [...builtIns, ...own.map(({ key }) => key)];
    return err({ code: "invalid_input", reason: "unsupported_field", field: plan.field, supported });
  }
  const separator = builtIn === undefined ? column?.separator : separatorOf(builtIn);
  // Calibre would split the new name into several items, which is not offered (ADR-0037).
  if (separator !== undefined && plan.newName?.includes(separator)) {
    return err({ code: "invalid_input", reason: "separator_in_new_name", field, newName: plan.newName, separator });
  }
  return ok(field);
}

/** Whether the call names a built-in Field these tools support; any other name is looked for among the custom columns. */
export const namesBuiltIn = ({ field }: ItemChangePlan): boolean => BUILT_IN_FIELDS.some((name) => name === field);

/** The change as one text, the same for the same call. */
export function canonicalItemChange({ action, field, item, newName, query }: ItemChangePlan): string {
  // JSON writes an absent value in an array as null, so each place keeps its meaning.
  return JSON.stringify([action, field, item, newName, query]);
}
