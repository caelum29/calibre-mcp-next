// The removal of a Saved search or a Virtual library (#499, #500): a Preview that names what uses it,
// with its Confirmation, and the removal an accepted one applies (ADR-0003). A domain service over the
// calls a use-case gives it, since use-cases never call each other (ADR-0019).
import type { ContentServerError } from "../content-server/content-server-error.js";
import { err, ok, type Result } from "../kernel/result.js";
import { referencesTo, type NamedDefinitions } from "../library/named-search-references.js";
import type { NamedDefinition, NamedSearches } from "../library/named-searches.js";
import {
  definitionCallDigest,
  definitionHeld,
  type ConfirmationRefused,
  type DefinitionBinding,
} from "./confirmation.js";
import {
  runConfirmationRoute,
  type ConfirmationAnswer,
  type Refusal,
  type RouteCalls,
  type RouteError,
  type RouteScope,
} from "./confirmation-route.js";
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

/** The purpose of a removal's Confirmation, by its kind. */
type Purpose = (typeof KINDS)[keyof typeof KINDS]["purpose"];

/** What the removal asks of its use-case: the Library, and the reads and the write of one kind. */
export interface RemovalCalls<Refused extends Refusal> extends RouteCalls<Refused> {
  kind: keyof NamedSearches;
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
  confirmation?: ConfirmationAnswer | undefined;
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
export type RemovalError<Refused> = RouteError<Refused, Failure>;

/** The Preview of a removal, or the removal its accepted Confirmation applies. */
export function removeDefinition<Refused extends Refusal>(
  calls: RemovalCalls<Refused>,
  { name, library, confirmation }: RemovalRequest,
): Promise<Result<RemovalReport, RemovalError<Refused>>> {
  const { purpose, spelled } = KINDS[calls.kind];
  // The Preview shows the Library's spelling, so a confirming call that repeats it is the same call.
  const call = definitionCallDigest(calls.signer, spelled(name));
  return runConfirmationRoute(
    calls,
    { purpose, call, library, confirmation },
    {
      preview: (scope) => preview(calls, scope, name),
      declined: (libraryId, binding) => ({ outcome: "declined", libraryId, name: binding.name }),
      confirm: ({ libraryId }, binding) => apply(calls, libraryId, binding),
    },
  );
}

/** What the removal of `name` would do, with its signed Confirmation. */
async function preview(
  calls: RemovalCalls<Refusal>,
  { libraryId, issue }: RouteScope<Purpose>,
  name: string,
): Promise<Result<RemovalReport, Failure>> {
  const { kind } = calls;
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
  return ok({
    outcome: "preview",
    libraryId,
    name: definition.name,
    expression: definition.expression,
    references,
    ...issue({ shape: "definition", ...definition }),
  });
}

/** The accepted removal: re-read, refuse when the definition is no longer the one shown, else remove it once. */
async function apply(
  { signer, read, remove }: RemovalCalls<Refusal>,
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
