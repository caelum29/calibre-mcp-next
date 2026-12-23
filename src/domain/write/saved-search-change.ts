// What one calibre_manage_saved_searches call asks for (#499, ADR-0044): its action with the arguments
// that action needs, or why the call is refused before anything is sent. Pure.
import { err, ok, type Result } from "../kernel/result.js";
import { namesDefinition, type NamedDefinition } from "../library/named-searches.js";

/** What the tool does with a Library's Saved searches; Calibre has no rename for them. */
export const SAVED_SEARCH_ACTIONS = ["list", "save", "remove"] as const;

type SavedSearchAction = (typeof SAVED_SEARCH_ACTIONS)[number];

/** What a call names, before any check. */
export interface SavedSearchCall {
  action: string;
  name?: string | undefined;
  expression?: string | undefined;
  /** Refused whenever given: it is calibre_manage_virtual_libraries' (#500). */
  newName?: unknown;
}

/** A call that passed the checks no Library is needed for. */
export type SavedSearchPlan =
  | { action: "list" }
  | { action: "save"; name: string; expression: string }
  | { action: "remove"; name: string };

/** Why a call is refused before anything is written. */
export type SavedSearchInvalid =
  | { code: "invalid_input"; reason: "unknown_action"; action: string }
  | { code: "invalid_input"; reason: "new_name" | "no_expression" }
  | { code: "invalid_input"; reason: "no_name"; action: SavedSearchAction }
  | { code: "invalid_input"; reason: "quote_in_name"; name: string }
  /** The expression leads back to the Saved search it would be stored as, which Calibre cannot run. */
  | { code: "invalid_input"; reason: "names_itself"; name: string }
  /** The Library has no Saved search of that name; `names` are the ones it has. */
  | { code: "invalid_input"; reason: "unknown_name"; name: string; names: string[] };

const INVALID = { code: "invalid_input" } as const;

/** The plan of `call`, or why it is refused. */
export function planSavedSearch(call: SavedSearchCall): Result<SavedSearchPlan, SavedSearchInvalid> {
  const action = SAVED_SEARCH_ACTIONS.find((known) => known === call.action);
  if (action === undefined) return err({ ...INVALID, reason: "unknown_action", action: call.action });
  if (call.newName !== undefined) return err({ ...INVALID, reason: "new_name" });
  if (action === "list") return ok({ action });
  const { name = "", expression = "" } = call;
  if (name.trim() === "") return err({ ...INVALID, reason: "no_name", action });
  // A removal finds the name as it is stored, blanks around it included.
  return action === "remove" ? ok({ action, name }) : planSave(name.trim(), expression.trim());
}

function planSave(name: string, expression: string): Result<SavedSearchPlan, SavedSearchInvalid> {
  if (expression === "") return err({ ...INVALID, reason: "no_expression" });
  // search:"=Name" has no way to write a quote inside the name, so nobody could use it.
  if (name.includes('"')) return err({ ...INVALID, reason: "quote_in_name", name });
  // Calibre stores it when the name is there already, and then answers 500 to every search with it (#499).
  const itself = { kind: "savedSearches", name } as const;
  if (namesDefinition(expression, itself)) return err({ ...INVALID, reason: "names_itself", name });
  return ok({ action: "save", name, expression });
}

/**
 * The definition a call's `name` means: the one with exactly that name, else the one that differs only
 * in case, as Calibre's `search:` finds it. Undefined when the Library has neither.
 */
export function findDefinition(definitions: readonly NamedDefinition[], name: string): NamedDefinition | undefined {
  const folded = name.toLowerCase();
  return definitions.find((one) => one.name === name) ?? definitions.find((one) => one.name.toLowerCase() === folded);
}
