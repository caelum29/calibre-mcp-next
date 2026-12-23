// The removal of a Saved search or a Virtual library (#499, #500): a Preview that names what uses it,
// with its Confirmation, and the removal an accepted one applies (ADR-0003). A domain service over the
// calls a use-case gives it, since use-cases never call each other (ADR-0019).
import type { ContentServerError } from "../content-server/content-server-error.js";
import { err, ok, type Result } from "../kernel/result.js";
import { inLibrary, type InLibrary } from "../library/in-library.js";
import type { BoundToOtherLibrary } from "../library/library-choice.js";
import { referencesTo, type NamedDefinitions } from "../library/named-search-references.js";
import type { NamedDefinition, NamedSearches } from "../library/named-searches.js";
import {
  definitionCallDigest,
  definitionHeld,
  issueBinding,
  OTHER_CALL,
  readBinding,
  type ConfirmationRefused,
  type ConfirmationSigner,
  type DefinitionBinding,
} from "./confirmation.js";
import type {
  DefinitionDeclined,
  DefinitionPreview,
  DefinitionRemoved,
  DefinitionUnconfirmed,
} from "./definition-report.js";
import { landed } from "./definition-write.js";
import { findDefinition } from "./saved-search-change.js";

/** How each kind is removed: its Confirmation's purpose and how Calibre reads a name of it. */
const KINDS = {
  // `search:` ignores the case of a name (#497)
  savedSearches: {
    purpose: "remove_saved_search",
    find: findDefinition,
    spelled: (name: string) => name.toLowerCase(),
  },
  // `vl:` matches it (#497)
  virtualLibraries: {
    purpose: "remove_virtual_library",
    find: (definitions: readonly NamedDefinition[], name: string) => definitions.find((one) => one.name === name),
    spelled: (name: string) => name,
  },
} as const;

/** What the removal asks of its use-case: the Library, and the reads and the write of one kind. */
export interface RemovalCalls<Refused> {
  kind: keyof NamedSearches;
  signer: ConfirmationSigner;
  now: () => number;
  /** The Library of this write; `boundLibraryId` is the Confirmation's (ADR-0026). */
  resolve: (choice: {
    requested: string | undefined;
    boundLibraryId?: string;
  }) => Promise<Result<string, Refused | BoundToOtherLibrary>>;
  /** Every definition of the kind, with its expression. */
  read: (libraryId: string) => Promise<Result<NamedDefinition[], ContentServerError>>;
  /** `own` with every definition of the other kind, for the Preview's references. */
  withOthers: (libraryId: string, own: NamedDefinition[]) => Promise<Result<NamedDefinitions, ContentServerError>>;
  remove: (libraryId: string, name: string) => Promise<Result<void, ContentServerError>>;
}

/** One `remove` call. */
export interface RemovalRequest {
  name: string;
  library?: string | undefined;
  /** The Confirmation token of a Preview and whether the human accepted it. */
  confirmation?: { token: string; accepted: boolean } | undefined;
}

/** What a `remove` call did. */
export type RemovalReport = DefinitionPreview | DefinitionRemoved | DefinitionDeclined;

/** The Library has no definition of that name; `names` are the ones it has of the kind. */
interface UnknownDefinition {
  code: "invalid_input";
  reason: "unknown_name";
  name: string;
  names: string[];
}

type Failure = ContentServerError | ConfirmationRefused | UnknownDefinition | DefinitionUnconfirmed<"remove">;

/** Every way a removal can fail; after the Library is resolved, a failure names it (#138). */
export type RemovalError<Refused> = Refused | ConfirmationRefused | InLibrary<Failure>;

const isBoundElsewhere = (error: unknown): error is BoundToOtherLibrary =>
  typeof error === "object" && error !== null && "code" in error && error.code === "bound_to_other_library";

/** The Preview of a removal, or the removal its accepted Confirmation applies. */
export async function removeDefinition<Refused extends object>(
  calls: RemovalCalls<Refused>,
  { name, library: requested, confirmation }: RemovalRequest,
): Promise<Result<RemovalReport, RemovalError<Refused>>> {
  const { purpose, spelled } = KINDS[calls.kind];
  // The Preview shows the Library's spelling, so a confirming call that repeats it is the same call.
  const call = definitionCallDigest(calls.signer, spelled(name));
  const read = confirmation
    ? readBinding(calls.signer, confirmation.token, { purpose, call, now: calls.now() })
    : ok(undefined);
  if (!read.ok) return read;
  const binding = read.value;
  // The Confirmation names its Library, so the confirming call counts as naming it (ADR-0026).
  const library = await calls.resolve({ requested, ...(binding && { boundLibraryId: binding.libraryId }) });
  if (!library.ok) return isBoundElsewhere(library.error) ? err(OTHER_CALL) : err(library.error);
  const libraryId = library.value;
  if (!binding) return inLibrary(libraryId, await preview(calls, libraryId, { name, call }));
  if (!confirmation?.accepted) return ok({ outcome: "declined", libraryId, name: binding.name });
  return inLibrary(libraryId, await apply(calls, libraryId, binding));
}

/** What the removal of `name` would do, with its signed Confirmation. */
async function preview(
  calls: RemovalCalls<unknown>,
  libraryId: string,
  { name, call }: { name: string; call: string },
): Promise<Result<DefinitionPreview, Failure>> {
  const { kind, signer, now } = calls;
  const own = await calls.read(libraryId);
  if (!own.ok) return own;
  const definition = KINDS[kind].find(own.value, name);
  if (!definition) {
    return err({ code: "invalid_input", reason: "unknown_name", name, names: own.value.map((one) => one.name) });
  }
  // A Preview that could not read what names it would hide what the removal breaks, so it fails instead.
  const definitions = await calls.withOthers(libraryId, own.value);
  if (!definitions.ok) return definitions;
  const references = referencesTo({ kind, name: definition.name }, definitions.value);
  const { purpose } = KINDS[kind];
  const binding = { purpose, shape: "definition", libraryId, call, ...definition } as const;
  const issued = issueBinding(signer, binding, now());
  return ok({
    outcome: "preview",
    libraryId,
    name: definition.name,
    expression: definition.expression,
    references,
    confirmation: issued.token,
    expiresAt: new Date(issued.expiresAt).toISOString(),
  });
}

/** The accepted removal: re-read, refuse when the definition is no longer the one shown, else remove it once. */
async function apply(
  { signer, read, remove }: RemovalCalls<unknown>,
  libraryId: string,
  binding: DefinitionBinding,
): Promise<Result<DefinitionRemoved, Failure>> {
  const { name } = binding;
  const current = await read(libraryId);
  if (!current.ok) return current;
  const definition = current.value.find((one) => one.name === name);
  const held = definitionHeld(signer, binding, definition);
  if (held !== "held") return err(held);
  const removed = await landed({
    answer: await remove(libraryId, name),
    read: () => read(libraryId),
    isStored: (now) => now.every((one) => one.name !== name),
    call: { action: "remove", name },
  });
  if (!removed.ok) return removed;
  return ok({ outcome: "removed", libraryId, name, expression: definition?.expression ?? "", ...removed.value });
}
