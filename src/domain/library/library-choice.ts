// Which Library a tool call means: the one it names or is bound to, else the Default Library, which for a read is
// the one CALIBRE_MCP_LIBRARY names (#701) and which a write may not use while several are served (ADR-0026).
// Pure: the LibraryResolver passes in what `/ajax/library-info` said and what the setting says.
import type { LibraryInfo } from "./library.js";
import { err, ok, type Result } from "../kernel/result.js";

/**
 * Why no Library could be chosen: the call named one the Content Server does not serve (`unknown`),
 * it is a read that named none and the setting names one not served (`unknown_setting`), it named
 * none and there is no usable Default Library (`no_default`), or it is a write that named none while
 * more than one Library is served (`write_needs_library`, ADR-0026).
 */
export type LibraryNotFoundReason = "unknown" | "unknown_setting" | "no_default" | "write_needs_library";

/** The call named no served Library (`libraryId` null: it named none). */
export type LibraryNotFound = {
  code: "library_not_found";
  libraryId: string | null;
  /** The Library IDs the Content Server serves, so the message can offer them. */
  known: string[];
} & (
  | { reason: Exclude<LibraryNotFoundReason, "unknown_setting">; setting?: never }
  /** `setting` is what CALIBRE_MCP_LIBRARY says. */
  | { reason: "unknown_setting"; setting: string }
);

/** The Library ID a call means. A Library ID wins over a display name that happens to equal it. */
export function chooseLibrary(info: LibraryInfo, requested: string | undefined): Result<string, LibraryNotFound> {
  const known = info.libraries.map((library) => library.id);
  const wanted = requested ?? info.defaultLibraryId;
  const byId = info.libraries.find((library) => library.id === wanted);
  const byName = info.libraries.find((library) => library.name === wanted);
  const chosen = byId ?? (requested === undefined ? undefined : byName);
  if (chosen) return ok(chosen.id);
  const reason = requested === undefined ? "no_default" : "unknown";
  return err({ code: "library_not_found", reason, libraryId: requested ?? null, known });
}

/**
 * The Default Library a read that names none reads: the one the setting names, else the Content
 * Server's own. A setting that names no served Library is a failure, never another Library (#701).
 */
export function chooseDefaultLibrary(info: LibraryInfo, setting: string | undefined): Result<string, LibraryNotFound> {
  if (setting === undefined) return chooseLibrary(info, undefined);
  const chosen = chooseLibrary(info, setting);
  return chosen.ok ? chosen : err({ ...chosen.error, reason: "unknown_setting", libraryId: null, setting });
}

/** The Library ID of the Default Library, undefined when there is none: what a listing marks. */
export function defaultLibraryIdOf(info: LibraryInfo, setting: string | undefined): string | undefined {
  const chosen = chooseDefaultLibrary(info, setting);
  return chosen.ok ? chosen.value : undefined;
}

/** The status warning for a setting that names no served Library: every read that names none would fail. */
export function settingWarnings(info: LibraryInfo, setting: string | undefined): string[] {
  if (setting === undefined || chooseDefaultLibrary(info, setting).ok) return [];
  const known = info.libraries.map((library) => library.id);
  return [
    `${unservedSetting(setting)}, so a read that names no Library is refused. Library IDs served: ${listedIds(known)}. Fix or remove it and restart this server.`,
  ];
}

/** Whether the call reads a Library or changes it: a write may not fall back on the Default Library. */
export type LibraryPurpose = "read" | "write";

/** What a call says about its Library. */
export interface LibraryRequest {
  /** The `library_id` argument: a Library ID or display name. */
  requested?: string | undefined;
  /** The Library ID a Cursor, Handle or Confirmation of the call is bound to. */
  boundLibraryId?: string | undefined;
  purpose: LibraryPurpose;
}

/** The call's Cursor, Handle or Confirmation is bound to another Library than the one it names. */
export interface BoundToOtherLibrary {
  code: "bound_to_other_library";
}

/** Whether a failure to resolve a Library is this one, which a Cursor and a Confirmation answer in their own terms. */
export const isBoundElsewhere = (error: object): error is BoundToOtherLibrary =>
  "code" in error && error.code === "bound_to_other_library";

/**
 * The Library ID a call means, from what it names and what it is bound to. A bound Library counts
 * as named, and must be the Library the argument names, if any. `setting` decides only for a read
 * that names none: a write never takes its Library from it.
 */
export function resolveLibrary(
  info: LibraryInfo,
  { requested, boundLibraryId, purpose }: LibraryRequest,
  setting?: string,
): Result<string, LibraryNotFound | BoundToOtherLibrary> {
  const named = requested ?? boundLibraryId;
  // The Default Library need not be the one open in the GUI: a write must not land there unasked (ADR-0026).
  if (purpose === "write" && named === undefined && info.libraries.length > 1) {
    const known = info.libraries.map((library) => library.id);
    return err({ code: "library_not_found", reason: "write_needs_library", libraryId: null, known });
  }
  const chosen =
    named === undefined && purpose === "read" ? chooseDefaultLibrary(info, setting) : chooseLibrary(info, named);
  // Checked after the name is resolved: "My Books" and "My_Books" are the same Library.
  if (chosen.ok && boundLibraryId !== undefined && boundLibraryId !== chosen.value) {
    return err({ code: "bound_to_other_library" });
  }
  return chosen;
}

// What is wrong with a CALIBRE_MCP_LIBRARY that names no served Library, as both texts about it say it.
const unservedSetting = (setting: string): string =>
  `The setting CALIBRE_MCP_LIBRARY is "${setting}", and the Content Server serves no such Library`;

/** The Library IDs of a text, or that there are none. */
export const listedIds = (known: string[]): string => (known.length > 0 ? known.join(", ") : "none");

// The server reads its settings once, so a changed one needs a restart.
const SETTING_FIX = "the user can fix or remove it and restart this server";

/** What the model reads when no Library could be chosen, and the Library IDs it may pass instead. */
export function describeLibraryNotFound(error: LibraryNotFound): string {
  return `${notFoundCause(error)} Pass library_id as one of these Library IDs: ${listedIds(error.known)} (calibre_list_libraries lists them with their names).`;
}

function notFoundCause(error: LibraryNotFound): string {
  if (error.reason === "unknown_setting") return `${unservedSetting(error.setting)}: ${SETTING_FIX}.`;
  if (error.reason === "write_needs_library") {
    return "This call changes a Library and the Content Server serves more than one, so it must name which.";
  }
  return error.libraryId === null
    ? "No library was named and the Content Server has no default Library it serves."
    : `The Content Server serves no Library "${error.libraryId}".`;
}
