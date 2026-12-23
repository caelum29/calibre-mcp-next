// What one calibre_manage_saved_searches call asks for (#499, ADR-0044): its action with the arguments
// that action needs, or why the call is refused before anything is sent. Pure.
import type { Result } from "../kernel/result.js";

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
  /** The expression names the Saved search it would be stored as, which Calibre cannot run. */
  | { code: "invalid_input"; reason: "names_itself"; name: string }
  /** The Library has no Saved search of that name; `names` are the ones it has. */
  | { code: "invalid_input"; reason: "unknown_name"; name: string; names: string[] };

/** The plan of `call`, or why it is refused. */
export function planSavedSearch(call: SavedSearchCall): Result<SavedSearchPlan, SavedSearchInvalid> {
  throw new Error(`not implemented: ${call.action}`);
}
