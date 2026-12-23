// Use-case: a Library's Saved searches (calibre_manage_saved_searches, #499, ADR-0044). `list` counts
// the first 20; `save` runs the expression before it stores it, and stores none that leads back to its own
// name; `remove` asks for a Confirmation bound to the name and its expression (ADR-0003). A write with
// no answer is checked by one read (ADR-0027). Domain + ports only.
import { searchHintsOf } from "../domain/book/search-hints-of.js";
import { sentExpression } from "../domain/book/sent-expression.js";
import type { ContentServerError } from "../domain/content-server/content-server-error.js";
import { err, ok, type Result } from "../domain/kernel/result.js";
import { inLibrary, type InLibrary } from "../domain/library/in-library.js";
import type { BoundToOtherLibrary } from "../domain/library/library-choice.js";
import { leadsBackTo, referencesTo } from "../domain/library/named-search-references.js";
import type { NamedDefinition } from "../domain/library/named-searches.js";
import {
  definitionCallDigest,
  definitionHeld,
  issueBinding,
  OTHER_CALL,
  readBinding,
  type ConfirmationRefused,
  type DefinitionBinding,
} from "../domain/write/confirmation.js";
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
  confirmation?: { token: string; accepted: boolean } | undefined;
}

/** Every way a call can fail; after the Library is resolved, a failure names it (#138). */
export type ManageSavedSearchesError =
  // A Confirmation bound to another Library is refused as other_call, in the Confirmation's terms.
  | Exclude<LibraryResolutionError, BoundToOtherLibrary>
  | ConfirmationRefused
  | SavedSearchInvalid
  | InLibrary<ContentServerError | ConfirmationRefused | SavedSearchInvalid | SavedSearchUnconfirmed>;

type Failure = ContentServerError | ConfirmationRefused | SavedSearchInvalid | SavedSearchUnconfirmed;

/** A search that answers only how many Books it finds. */
const COUNT_ONLY = { offset: 0, limit: 0 } as const;

/** Lists, saves or removes a Library's Saved searches, as the call's action says. */
export async function manageSavedSearches(
  ports: ManageSavedSearchesPorts,
  request: ManageSavedSearchesRequest,
): Promise<Result<SavedSearchReport, ManageSavedSearchesError>> {
  const plan = planSavedSearch(request);
  if (!plan.ok) return plan;
  if (plan.value.action === "remove") return remove(ports, request, plan.value.name);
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
  const sent = sentExpression(asked.expression);
  const found = await server.search(libraryId, sent.query, COUNT_ONLY);
  if (!found.ok) return found;
  const before = await server.savedSearches(libraryId);
  if (!before.ok) return before;
  const replaced = findDefinition(before.value, asked.name);
  const definition = { name: replaced?.name ?? asked.name, expression: sent.query };
  if (replaced) {
    // Only a name the Library has can be led back to: Calibre has just run every definition on the way.
    const virtualLibraries = await server.virtualLibraries(libraryId);
    if (!virtualLibraries.ok) return virtualLibraries;
    const definitions = { savedSearches: before.value, virtualLibraries: virtualLibraries.value };
    if (leadsBackTo(definition.name, sent.query, definitions)) {
      return err({ code: "invalid_input", reason: "names_itself", name: definition.name });
    }
  }
  const written = await landed(server, libraryId, {
    answer: await writes.addSavedSearch(libraryId, definition),
    isStored: (now) => now.some(({ name, expression }) => name === definition.name && expression === sent.query),
    call: { action: "save", name: definition.name },
  });
  if (!written.ok) return written;
  const { total } = found.value;
  const hints = await searchHintsOf(server, { libraryId, query: asked.expression, total });
  const saved = {
    libraryId,
    ...definition,
    ...(sent.rewritten && { askedExpression: asked.expression }),
    bookCount: total,
    ...(hints.length > 0 && { hints }),
    ...written.value,
  };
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

/** The Preview of a removal, or the removal its accepted Confirmation applies. */
async function remove(
  ports: ManageSavedSearchesPorts,
  { library: requested, confirmation }: ManageSavedSearchesRequest,
  name: string,
): Promise<Result<SavedSearchReport, ManageSavedSearchesError>> {
  // The Preview shows the Library's spelling, so a confirming call that repeats it is the same call.
  const call = definitionCallDigest(ports.signer, name.toLowerCase());
  if (!confirmation) {
    const library = await ports.libraries.resolve({ requested, purpose: "write" });
    return library.ok ? inLibrary(library.value, await preview(ports, library.value, { name, call })) : library;
  }
  const read = readBinding(ports.signer, confirmation.token, {
    purpose: "remove_saved_search",
    call,
    now: ports.clock.now(),
  });
  if (!read.ok) return read;
  const binding = read.value;
  // The Confirmation names its Library, so the confirming call counts as naming it (ADR-0026).
  const library = await ports.libraries.resolve({ requested, boundLibraryId: binding.libraryId, purpose: "write" });
  if (!library.ok) return library.error.code === "bound_to_other_library" ? err(OTHER_CALL) : err(library.error);
  if (!confirmation.accepted) return ok({ outcome: "declined", libraryId: library.value, name: binding.name });
  return inLibrary(library.value, await apply(ports, library.value, binding));
}

/** What the removal of `name` would do, with its signed Confirmation. */
async function preview(
  { server, signer, clock }: ManageSavedSearchesPorts,
  libraryId: string,
  { name, call }: { name: string; call: string },
): Promise<Result<SavedSearchReport, Failure>> {
  const read = await server.savedSearches(libraryId);
  if (!read.ok) return read;
  const savedSearches = read.value;
  const definition = findDefinition(savedSearches, name);
  if (!definition) {
    const names = savedSearches.map((one) => one.name);
    return err({ code: "invalid_input", reason: "unknown_name", name, names });
  }
  // A Preview that could not read what names it would hide what the removal breaks, so it fails instead.
  const virtualLibraries = await server.virtualLibraries(libraryId);
  if (!virtualLibraries.ok) return virtualLibraries;
  const references = referencesTo(
    { kind: "savedSearches", name: definition.name },
    { savedSearches, virtualLibraries: virtualLibraries.value },
  );
  const binding = { purpose: "remove_saved_search", shape: "definition", libraryId, call, ...definition } as const;
  const issued = issueBinding(signer, binding, clock.now());
  return ok({
    outcome: "preview",
    libraryId,
    ...definition,
    references,
    confirmation: issued.token,
    expiresAt: new Date(issued.expiresAt).toISOString(),
  });
}

/** The accepted removal: re-read, refuse when the Saved search is no longer the one shown, else remove it once. */
async function apply(
  { server, writes, signer }: ManageSavedSearchesPorts,
  libraryId: string,
  binding: DefinitionBinding,
): Promise<Result<SavedSearchReport, Failure>> {
  const { name } = binding;
  const current = await server.savedSearches(libraryId);
  if (!current.ok) return current;
  const definition = current.value.find((one) => one.name === name);
  const held = definitionHeld(signer, binding, definition);
  if (held !== "held") return err(held);
  const removed = await landed(server, libraryId, {
    answer: await writes.removeSavedSearch(libraryId, name),
    isStored: (now) => now.every((one) => one.name !== name),
    call: { action: "remove", name },
  });
  if (!removed.ok) return removed;
  return ok({ outcome: "removed", libraryId, name, expression: definition?.expression ?? "", ...removed.value });
}

/** One write's answer, how the list looks once it is done, and what an Unconfirmed write names. */
interface SentChange {
  answer: Result<void, ContentServerError>;
  isStored: (now: readonly NamedDefinition[]) => boolean;
  call: Pick<SavedSearchUnconfirmed, "action" | "name">;
}

/** Whether the write is done: by its answer, or by one read when none came, which is no retry (ADR-0027). */
async function landed(
  server: Pick<SavedSearchServer, "savedSearches">,
  libraryId: string,
  { answer, isStored, call }: SentChange,
): Promise<Result<{ confirmedByReRead: boolean }, ContentServerError | SavedSearchUnconfirmed>> {
  if (answer.ok) return ok({ confirmedByReRead: false });
  if (answer.error.code !== "write_unconfirmed") return answer;
  const now = await server.savedSearches(libraryId);
  return now.ok && isStored(now.value) ? ok({ confirmedByReRead: true }) : err({ ...answer.error, ...call });
}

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
