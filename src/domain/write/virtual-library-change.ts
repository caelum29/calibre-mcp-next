// What one calibre_manage_virtual_libraries call asks for (#500, ADR-0044): its action with the
// arguments that action needs, or why the call is refused before anything is sent. Pure.
import { err, ok, type Result } from "../kernel/result.js";
import { namesDefinition } from "../library/named-searches.js";

/** What the tool does with a Library's Virtual libraries. */
export const VIRTUAL_LIBRARY_ACTIONS = ["list", "save", "rename", "remove"] as const;

type VirtualLibraryAction = (typeof VIRTUAL_LIBRARY_ACTIONS)[number];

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

/** A call that passed the checks no Library is needed for. */
export type VirtualLibraryPlan =
  | { action: "list" }
  | { action: "save"; name: string; expression: string }
  | { action: "rename"; name: string; newName: string }
  | { action: "remove"; name: string };

const INVALID = { code: "invalid_input" } as const;

/** The plan of `call`, or why it is refused. */
export function planVirtualLibrary(call: VirtualLibraryCall): Result<VirtualLibraryPlan, VirtualLibraryInvalid> {
  const action = VIRTUAL_LIBRARY_ACTIONS.find((known) => known === call.action);
  if (action === undefined) return err({ ...INVALID, reason: "unknown_action", action: call.action });
  if (action !== "rename" && call.newName !== undefined) {
    return err({ ...INVALID, reason: "new_name_outside_rename" });
  }
  return action === "list" ? ok({ action }) : planNamed(action, call);
}

/** The plan of an action on one Virtual library. */
function planNamed(
  action: Exclude<VirtualLibraryAction, "list">,
  { name = "", expression = "", newName = "" }: VirtualLibraryCall,
): Result<VirtualLibraryPlan, VirtualLibraryInvalid> {
  if (name.trim() === "") return err({ ...INVALID, reason: "no_name", action });
  switch (action) {
    // A removal and a rename find the name as it is stored, blanks around it included.
    case "remove":
      return ok({ action, name });
    case "rename":
      return planRename(name, newName.trim());
    case "save":
      return planSave(name.trim(), expression.trim());
  }
}

function planRename(name: string, newName: string): Result<VirtualLibraryPlan, VirtualLibraryInvalid> {
  if (newName === "") return err({ ...INVALID, reason: "no_new_name" });
  const refused = refusedNewName(newName);
  return refused ? err(refused) : ok({ action: "rename", name, newName });
}

function planSave(name: string, expression: string): Result<VirtualLibraryPlan, VirtualLibraryInvalid> {
  const refused = refusedNewName(name);
  if (refused) return err(refused);
  if (expression === "") return err({ ...INVALID, reason: "no_expression" });
  // Calibre stores it when the name is there already, and can then run it no more (#499).
  const itself = { kind: "virtualLibraries", name } as const;
  if (namesDefinition(expression, itself)) return err({ ...INVALID, reason: "names_itself", name });
  return ok({ action: "save", name, expression });
}

/** Why a Virtual library may not get `name`: nobody could use it, or Calibre's window keeps it for itself. */
function refusedNewName(name: string): VirtualLibraryInvalid | undefined {
  // vl:"Name" has no way to write a quote inside the name.
  if (name.includes('"')) return { ...INVALID, reason: "quote_in_name", name };
  // A leading * marks a temporary Virtual library of the GUI.
  return name.startsWith("*") ? { ...INVALID, reason: "star_name", name } : undefined;
}
