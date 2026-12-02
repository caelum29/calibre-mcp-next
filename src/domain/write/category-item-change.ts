// One change of a Category item on every Book that carries it (#240, ADR-0037): the checks a call
// passes, the Fields it can name, and the canonical form its Confirmation binds. Pure.
import type { CustomField } from "../book/book.js";
import type { Result } from "../kernel/result.js";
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

/** A call that passed the checks no Library is needed for; its Field may still be one it cannot name. */
export type ItemChangePlan = ItemChangeCall;

/** Why a call is refused before anything is written. */
export type ItemChangeInvalid =
  | { code: "invalid_input"; reason: "empty_item" | "empty_new_name" }
  | { code: "invalid_input"; reason: "separator_in_new_name"; field: string; newName: string; separator: string }
  /** `supported` names the Fields of the Library that take the call. */
  | { code: "invalid_input"; reason: "unsupported_field"; field: string; supported: string[] };

/** The plan of `call`, or why it is refused. */
export function planItemChange(call: ItemChangeCall): Result<ItemChangePlan, ItemChangeInvalid> {
  throw new Error(`not implemented: ${call.action}`);
}

/** The Field of `plan` as one the Library's `columns` allow, or why it is refused. */
export function supportedField(
  plan: ItemChangePlan,
  columns: readonly CustomField[],
): Result<CategoryField, ItemChangeInvalid> {
  throw new Error(`not implemented: ${plan.field} ${columns.length}`);
}

/** The change as one text, the same for the same call. */
export function canonicalItemChange(plan: ItemChangePlan): string {
  throw new Error(`not implemented: ${plan.action}`);
}
