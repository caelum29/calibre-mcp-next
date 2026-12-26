// Use-case: a Library's Saved searches (calibre_manage_saved_searches, #499, ADR-0044). `list` counts
// the first 20; `save` runs the expression before it stores it, and stores none that leads back to its own
// name; `remove` asks for a Confirmation bound to the name and its expression (ADR-0003). A write with
// no answer is checked by one read (ADR-0027). Domain + ports only.
import type { ContentServerError } from "../domain/content-server/content-server-error.js";
import { err, ok, type Result } from "../domain/kernel/result.js";
import { inLibrary, type InLibrary } from "../domain/library/in-library.js";
import type { BoundToOtherLibrary } from "../domain/library/library-choice.js";
import { leadsBackTo, type NamedDefinitions } from "../domain/library/named-search-references.js";
import type { NamedDefinition } from "../domain/library/named-searches.js";
import type { ConfirmationRefused } from "../domain/write/confirmation.js";
import type { ConfirmationAnswer, Refusal } from "../domain/write/confirmation-route.js";
import { removeDefinition, type RemovalCalls } from "../domain/write/definition-removal.js";
import { COUNT_ONLY, landed, ranExpression } from "../domain/write/definition-write.js";
import {
  findDefinition,
  planSavedSearch,
  type SavedSearchCall,
  type SavedSearchInvalid,
} from "../domain/write/saved-search-change.js";
import {
  MAX_COUNTED,
  type ListedSavedSearch,
  type SavedSearchReport,
  type SavedSearchUnconfirmed,
} from "../domain/write/saved-search-report.js";
import type { ContentServer, ContentServerWrites } from "./ports/content-server.js";
import type { LibraryResolutionError, LibraryResolver } from "./ports/library-resolver.js";
import type { Clock, Signer } from "./ports/runtime.js";

type SavedSearchServer = Pick<
  ContentServer,
  "savedSearches" | "virtualLibraries" | "search" | "searchTerms" | "categories"
>;

/** The ports manageSavedSearches reads, writes and signs through. */
export interface ManageSavedSearchesPorts {
  server: SavedSearchServer;
  writes: Pick<ContentServerWrites, "addSavedSearch" | "removeSavedSearch">;
  libraries: LibraryResolver;
  signer: Signer;
  clock: Clock;
}

/** One call: its action and arguments, the Library, and the human's answer to an earlier Preview, if any. */
export interface ManageSavedSearchesRequest extends SavedSearchCall {
  /** Library ID or display name; omitted = the only Library, or the Confirmation's (ADR-0026). */
  library?: string | undefined;
  /** The Confirmation token of a removal's Preview and whether the human accepted it. */
  confirmation?: ConfirmationAnswer | undefined;
}

/** Every way a call can fail; after the Library is resolved, a failure names it (#138). */
export type ManageSavedSearchesError =
  // A Confirmation bound to another Library is refused as other_call, in the Confirmation's terms.
  | Exclude<LibraryResolutionError, BoundToOtherLibrary>
  | ConfirmationRefused
  | SavedSearchInvalid
  | InLibrary<ContentServerError | ConfirmationRefused | SavedSearchInvalid | SavedSearchUnconfirmed>;

type Failure = ContentServerError | ConfirmationRefused | SavedSearchInvalid | SavedSearchUnconfirmed;

/** Lists, saves or removes a Library's Saved searches, as the call's action says. */
export async function manageSavedSearches(
  ports: ManageSavedSearchesPorts,
  request: ManageSavedSearchesRequest,
): Promise<Result<SavedSearchReport, ManageSavedSearchesError>> {
  const plan = planSavedSearch(request);
  if (!plan.ok) return plan;
  if (plan.value.action === "remove") {
    const { library: requested, confirmation } = request;
    return removeDefinition(removalCalls(ports), { name: plan.value.name, library: requested, confirmation });
  }
  const library = await ports.libraries.resolve({
    requested: request.library,
    // A list changes nothing, so it may fall back on the Default Library; a save may not (ADR-0026).
    purpose: plan.value.action === "list" ? "read" : "write",
  });
  if (!library.ok) return library;
  const libraryId = library.value;
  return inLibrary(
    libraryId,
    plan.value.action === "list" ? await list(ports.server, libraryId) : await save(ports, libraryId, plan.value),
  );
}

/** Every Saved search of the Library, the first {@link MAX_COUNTED} with a Book count. */
async function list(
  server: SavedSearchServer,
  libraryId: string,
): Promise<Result<SavedSearchReport, ContentServerError>> {
  const read = await server.savedSearches(libraryId);
  if (!read.ok) return read;
  const savedSearches = await Promise.all(
    read.value.map(async (definition, i): Promise<ListedSavedSearch> => {
      if (i >= MAX_COUNTED) return { ...definition, bookCount: "uncounted" };
      const found = await server.search(libraryId, definition.expression, COUNT_ONLY);
      // One Calibre cannot run is still listed: the list is where the user finds and fixes it.
      return found.ok
        ? { ...definition, bookCount: found.value.total }
        : { ...definition, bookCount: "unknown", countError: found.error.code };
    }),
  );
  return ok({ outcome: "listed", libraryId, savedSearches });
}

/** Stores the expression once Calibre has run it, over the Saved search of that name if there is one. */
async function save(
  { server, writes }: ManageSavedSearchesPorts,
  libraryId: string,
  asked: NamedDefinition,
): Promise<Result<SavedSearchReport, Failure>> {
  // Stored as it is sent, so the Saved search finds the Books counted here (ADR-0042).
  const ran = await ranExpression(server, libraryId, asked.expression);
  if (!ran.ok) return ran;
  const { query, ...counted } = ran.value;
  const before = await server.savedSearches(libraryId);
  if (!before.ok) return before;
  const replaced = findDefinition(before.value, asked.name);
  const definition = { name: replaced?.name ?? asked.name, expression: query };
  if (replaced) {
    // Only a name the Library has can be led back to: Calibre has just run every definition on the way.
    const definitions = await withVirtualLibraries(server, libraryId, before.value);
    if (!definitions.ok) return definitions;
    if (leadsBackTo(definition.name, query, definitions.value)) {
      return err({ code: "invalid_input", reason: "names_itself", name: definition.name });
    }
  }
  const written = await landed({
    answer: await writes.addSavedSearch(libraryId, definition),
    read: () => server.savedSearches(libraryId),
    isStored: (now) => now.some(({ name, expression }) => name === definition.name && expression === query),
    call: { action: "save", name: definition.name },
  });
  if (!written.ok) return written;
  const saved = { libraryId, ...definition, ...counted, ...written.value };
  if (replaced) return ok({ outcome: "replaced", ...saved, previousExpression: replaced.expression });
  // Only a Library's first Saved search breaks its Categories, in Calibre 9.21 (#810).
  const restartCalibre = before.value.length === 0 && (await categoriesBroken(server, libraryId));
  return ok({ outcome: "created", ...saved, restartCalibre });
}

/** Whether Calibre answers the Library's Categories with a 5xx; one that is slow or gone needs no restart advice. */
async function categoriesBroken(server: SavedSearchServer, libraryId: string): Promise<boolean> {
  const read = await server.categories(libraryId);
  return !read.ok && read.error.code === "server_error";
}

/** The Saved searches given, with the Library's Virtual libraries. */
async function withVirtualLibraries(
  server: SavedSearchServer,
  libraryId: string,
  savedSearches: NamedDefinition[],
): Promise<Result<NamedDefinitions, ContentServerError>> {
  const read = await server.virtualLibraries(libraryId);
  return read.ok ? ok({ savedSearches, virtualLibraries: read.value }) : read;
}

/** What the removal of a Saved search reads and writes through. */
const removalCalls = ({ server, writes, libraries, signer, clock }: ManageSavedSearchesPorts) =>
  ({
    kind: "savedSearches",
    signer,
    now: () => clock.now(),
    resolve: (request) => libraries.resolve(request),
    read: (libraryId) => server.savedSearches(libraryId),
    withOthers: (libraryId, own) => withVirtualLibraries(server, libraryId, own),
    remove: (libraryId, name) => writes.removeSavedSearch(libraryId, name),
  }) satisfies RemovalCalls<Refusal>;

/** manageSavedSearches bound to its ports: what the tool injects (ADR-0021). */
export type ManageSavedSearches = (
  request: ManageSavedSearchesRequest,
) => Promise<Result<SavedSearchReport, ManageSavedSearchesError>>;

/** Binds manageSavedSearches to its ports; the Write module calls it through provideOverPorts. */
export const createManageSavedSearches =
  (ports: ManageSavedSearchesPorts): ManageSavedSearches =>
  (request) =>
    manageSavedSearches(ports, request);

/** DI token for {@link ManageSavedSearches}. */
export const MANAGE_SAVED_SEARCHES = Symbol("ManageSavedSearches");
