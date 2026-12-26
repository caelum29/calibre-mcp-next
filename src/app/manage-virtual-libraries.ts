// Use-case: a Library's Virtual libraries (calibre_manage_virtual_libraries, #500, ADR-0044). `list`,
// `save`, `rename` and `remove`, a removal only on a Confirmation (ADR-0003). Domain + ports only.
import type { ContentServerError } from "../domain/content-server/content-server-error.js";
import { err, ok, type Result } from "../domain/kernel/result.js";
import { inLibrary, type InLibrary } from "../domain/library/in-library.js";
import type { BoundToOtherLibrary } from "../domain/library/library-choice.js";
import { leadsBackTo, referencesTo, type NamedDefinitions } from "../domain/library/named-search-references.js";
import type { NamedDefinition } from "../domain/library/named-searches.js";
import type { ConfirmationRefused } from "../domain/write/confirmation.js";
import type { ConfirmationAnswer, Refusal } from "../domain/write/confirmation-route.js";
import { removeDefinition, type RemovalCalls } from "../domain/write/definition-removal.js";
import { landed, ranExpression } from "../domain/write/definition-write.js";
import {
  planVirtualLibrary,
  type VirtualLibraryCall,
  type VirtualLibraryInvalid,
  type VirtualLibraryPlan,
} from "../domain/write/virtual-library-change.js";
import type { VirtualLibraryReport, VirtualLibraryUnconfirmed } from "../domain/write/virtual-library-report.js";
import type { ContentServer, ContentServerWrites } from "./ports/content-server.js";
import type { LibraryResolutionError, LibraryResolver } from "./ports/library-resolver.js";
import type { Clock, Signer } from "./ports/runtime.js";

type VirtualLibraryServer = Pick<
  ContentServer,
  "virtualLibraryCounts" | "virtualLibraries" | "savedSearches" | "search" | "searchTerms"
>;

/** The ports manageVirtualLibraries reads, writes and signs through. */
export interface ManageVirtualLibrariesPorts {
  server: VirtualLibraryServer;
  writes: Pick<ContentServerWrites, "addVirtualLibrary" | "renameVirtualLibrary" | "removeVirtualLibrary">;
  libraries: LibraryResolver;
  signer: Signer;
  clock: Clock;
}

/** One call: its action and arguments, the Library, and the human's answer to an earlier Preview, if any. */
export interface ManageVirtualLibrariesRequest extends VirtualLibraryCall {
  /** Library ID or display name; omitted = the only Library, or the Confirmation's (ADR-0026). */
  library?: string | undefined;
  /** The Confirmation token of a removal's Preview and whether the human accepted it. */
  confirmation?: ConfirmationAnswer | undefined;
}

/** Every way a call can fail; after the Library is resolved, a failure names it (#138). */
export type ManageVirtualLibrariesError =
  // A Confirmation bound to another Library is refused as other_call, in the Confirmation's terms.
  | Exclude<LibraryResolutionError, BoundToOtherLibrary>
  | ConfirmationRefused
  | VirtualLibraryInvalid
  | InLibrary<ContentServerError | ConfirmationRefused | VirtualLibraryInvalid | VirtualLibraryUnconfirmed>;

type Failure = ContentServerError | ConfirmationRefused | VirtualLibraryInvalid | VirtualLibraryUnconfirmed;

/** Lists, saves, renames or removes a Library's Virtual libraries, as the call's action says. */
export async function manageVirtualLibraries(
  ports: ManageVirtualLibrariesPorts,
  request: ManageVirtualLibrariesRequest,
): Promise<Result<VirtualLibraryReport, ManageVirtualLibrariesError>> {
  const planned = planVirtualLibrary(request);
  if (!planned.ok) return planned;
  const plan = planned.value;
  if (plan.action === "remove") {
    const { library: requested, confirmation } = request;
    return removeDefinition(removalCalls(ports), { name: plan.name, library: requested, confirmation });
  }
  const library = await ports.libraries.resolve({
    requested: request.library,
    // A list changes nothing, so it may fall back on the Default Library; a write may not (ADR-0026).
    purpose: plan.action === "list" ? "read" : "write",
  });
  if (!library.ok) return library;
  return inLibrary(library.value, await inOneLibrary(ports, library.value, plan));
}

function inOneLibrary(
  ports: ManageVirtualLibrariesPorts,
  libraryId: string,
  plan: Exclude<VirtualLibraryPlan, { action: "remove" }>,
): Promise<Result<VirtualLibraryReport, Failure>> {
  switch (plan.action) {
    case "list":
      return list(ports.server, libraryId);
    case "save":
      return save(ports, libraryId, plan);
    case "rename":
      return rename(ports, libraryId, plan);
  }
}

/** Every Virtual library of the Library, with Calibre's own Book count. */
async function list(
  server: VirtualLibraryServer,
  libraryId: string,
): Promise<Result<VirtualLibraryReport, ContentServerError>> {
  const read = await server.virtualLibraryCounts(libraryId);
  if (!read.ok) return read;
  const virtualLibraries = read.value.map((one) => ({ ...one, bookCount: one.bookCount ?? ("unknown" as const) }));
  return ok({ outcome: "listed", libraryId, virtualLibraries });
}

/** Stores the expression once Calibre has run it, over the Virtual library of that name if there is one. */
async function save(
  { server, writes }: ManageVirtualLibrariesPorts,
  libraryId: string,
  asked: NamedDefinition,
): Promise<Result<VirtualLibraryReport, Failure>> {
  // Stored as it is sent, so the Virtual library holds the Books counted here (ADR-0042).
  const ran = await ranExpression(server, libraryId, asked.expression);
  if (!ran.ok) return ran;
  const { query, ...counted } = ran.value;
  const before = await server.virtualLibraries(libraryId);
  if (!before.ok) return before;
  const definition = { name: asked.name, expression: query };
  // `vl:` matches the name's case, so only the exact name is replaced (#497).
  const replaced = before.value.find((one) => one.name === definition.name);
  if (replaced) {
    // Only a name the Library has can be led back to: Calibre has just run every definition on the way.
    const definitions = await withSavedSearches(server, libraryId, before.value);
    if (!definitions.ok) return definitions;
    const stored = { kind: "virtualLibraries", name: definition.name } as const;
    if (leadsBackTo(stored, query, definitions.value)) {
      return err({ code: "invalid_input", reason: "names_itself", name: definition.name });
    }
  }
  const written = await landed({
    // Calibre refuses a name it has unless told to replace it; a save always means to.
    answer: await writes.addVirtualLibrary(libraryId, { ...definition, replace: true }),
    read: () => server.virtualLibraries(libraryId),
    isStored: (now) => now.some(({ name, expression }) => name === definition.name && expression === query),
    call: { action: "save", name: definition.name },
  });
  if (!written.ok) return written;
  const saved = { libraryId, ...definition, ...counted, ...written.value };
  return replaced
    ? ok({ outcome: "replaced", ...saved, previousExpression: replaced.expression })
    : ok({ outcome: "created", ...saved });
}

/** Renames a Virtual library the Library has to a free name, and says what still names the old one. */
async function rename(
  { server, writes }: ManageVirtualLibrariesPorts,
  libraryId: string,
  { name, newName }: { name: string; newName: string },
): Promise<Result<VirtualLibraryReport, Failure>> {
  const before = await server.virtualLibraries(libraryId);
  if (!before.ok) return before;
  const names = before.value.map((one) => one.name);
  const definition = before.value.find((one) => one.name === name);
  if (!definition) return err({ code: "invalid_input", reason: "unknown_name", name, names });
  if (names.includes(newName)) return err({ code: "invalid_input", reason: "name_taken", name: newName, names });
  // Read before the write: a rename that could not say what it breaks is not made.
  const definitions = await withSavedSearches(server, libraryId, before.value);
  if (!definitions.ok) return definitions;
  const references = referencesTo({ kind: "virtualLibraries", name }, definitions.value);
  const written = await landed({
    answer: await writes.renameVirtualLibrary(libraryId, name, newName),
    read: () => server.virtualLibraries(libraryId),
    isStored: (now) => now.some((one) => one.name === newName) && now.every((one) => one.name !== name),
    call: { action: "rename", name },
  });
  if (!written.ok) return written;
  const { expression } = definition;
  return ok({ outcome: "renamed", libraryId, name, newName, expression, references, ...written.value });
}

/** The Virtual libraries given, with the Library's Saved searches. */
async function withSavedSearches(
  server: VirtualLibraryServer,
  libraryId: string,
  virtualLibraries: NamedDefinition[],
): Promise<Result<NamedDefinitions, ContentServerError>> {
  const read = await server.savedSearches(libraryId);
  return read.ok ? ok({ savedSearches: read.value, virtualLibraries }) : read;
}

/** What the removal of a Virtual library reads and writes through. */
const removalCalls = ({ server, writes, libraries, signer, clock }: ManageVirtualLibrariesPorts) =>
  ({
    kind: "virtualLibraries",
    signer,
    now: () => clock.now(),
    resolve: (request) => libraries.resolve(request),
    read: (libraryId) => server.virtualLibraries(libraryId),
    withOthers: (libraryId, own) => withSavedSearches(server, libraryId, own),
    remove: (libraryId, name) => writes.removeVirtualLibrary(libraryId, name),
  }) satisfies RemovalCalls<Refusal>;

/** manageVirtualLibraries bound to its ports: what the tool injects (ADR-0021). */
export type ManageVirtualLibraries = (
  request: ManageVirtualLibrariesRequest,
) => Promise<Result<VirtualLibraryReport, ManageVirtualLibrariesError>>;

/** Binds manageVirtualLibraries to its ports; the Write module calls it through provideOverPorts. */
export const createManageVirtualLibraries =
  (ports: ManageVirtualLibrariesPorts): ManageVirtualLibraries =>
  (request) =>
    manageVirtualLibraries(ports, request);

/** DI token for {@link ManageVirtualLibraries}. */
export const MANAGE_VIRTUAL_LIBRARIES = Symbol("ManageVirtualLibraries");
