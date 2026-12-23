// What one calibre_manage_virtual_libraries call asks for (#500, ADR-0044): its action with the
// arguments that action needs, or why the call is refused before anything is sent. Pure.

/** What a call names, before any check. */
export interface VirtualLibraryCall {
  action: string;
  name?: string | undefined;
  expression?: string | undefined;
  /** For `rename` only; refused on any other action. */
  newName?: string | undefined;
}

/** Why a call is refused before anything is written. */
export type VirtualLibraryInvalid =
  | { code: "invalid_input"; reason: "unknown_action"; action: string }
  | { code: "invalid_input"; reason: "new_name_outside_rename" | "no_new_name" | "no_expression" }
  | { code: "invalid_input"; reason: "no_name"; action: string }
  | { code: "invalid_input"; reason: "quote_in_name" | "star_name"; name: string }
  /** The expression leads back to the Virtual library it would be stored as, which Calibre cannot run. */
  | { code: "invalid_input"; reason: "names_itself"; name: string }
  /** The Library has no Virtual library of that name, or `new_name` is taken; `names` are the ones it has. */
  | { code: "invalid_input"; reason: "unknown_name" | "name_taken"; name: string; names: string[] };
