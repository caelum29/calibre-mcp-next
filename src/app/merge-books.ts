// Use-case: merge Source Books into a Target Book (calibre_merge_books, #493, ADR-0043). A call without a
// Confirmation makes the Preview of the whole merge; a call with an accepted one re-reads the Books and, only
// if none changed since, adds the missing Formats, writes the Fields and the cover, and sends the Source
// Books to Calibre's trash last. A step that fails stops the steps after it. Domain + ports only.
import type { BookSummaryRecord } from "../domain/book/book.js";
import { webUiLink } from "../domain/book/book-details.js";
import { withoutCoverQuery } from "../domain/book/book-files.js";
import type { ContentServerError } from "../domain/content-server/content-server-error.js";
import { readAnnotationCounts } from "../domain/curation/book-facts.js";
import { err, ok, type Result } from "../domain/kernel/result.js";
import type { InLibrary } from "../domain/library/in-library.js";
import type { BoundToOtherLibrary } from "../domain/library/library-choice.js";
import {
  mergeCallOf,
  mergePlan,
  mergePreviewOf,
  mergeSteps,
  type MergeCall,
  type MergeInvalid,
  type MergePlan,
  type MergePreview,
  type MergeReport,
  type MergeStep,
} from "../domain/write/book-merge.js";
import { callDigest, heldSince, type BooksBinding, type ConfirmationRefused } from "../domain/write/confirmation.js";
import { runConfirmationRoute, type ConfirmationAnswer, type RouteScope } from "../domain/write/confirmation-route.js";
import type { NoBookFound } from "../domain/write/removal.js";
import { missingFrom } from "../domain/write/report-lines.js";
import type { ContentServer, ContentServerWrites } from "./ports/content-server.js";
import type { LibraryResolutionError, LibraryResolver } from "./ports/library-resolver.js";
import type { Clock, Settings, Signer } from "./ports/runtime.js";

/** The ports mergeBooks reads, writes and signs through. */
export interface MergeBooksPorts {
  server: Pick<ContentServer, "annotations" | "bookSummaries" | "cover" | "formatFile" | "search">;
  writes: Pick<ContentServerWrites, "addFormat" | "deleteBooks" | "setFields">;
  libraries: LibraryResolver;
  signer: Signer;
  clock: Clock;
  /** The Content Server URL, for the web UI links (ADR-0003 point 5). */
  settings: Pick<Settings, "serverUrl">;
}

/** One call: the Target Book, its Source Books, their Library, and the human's answer to an earlier Preview, if any. */
export interface MergeBooksRequest {
  targetId: number;
  /** The first Source Book that has a value gives it, so their order counts. */
  sourceIds: readonly number[];
  /** Library ID or display name; omitted = the only Library or the Confirmation's (ADR-0026). */
  library?: string | undefined;
  /** The Confirmation token of the Preview and whether the human accepted it; absent = make a Preview. */
  confirmation?: ConfirmationAnswer | undefined;
}

/** Every way a merge can fail with nothing written; after the Library is resolved, a failure names it (#138). */
export type MergeBooksError =
  | MergeInvalid
  // A Confirmation bound to another Library is refused as other_call, in the Confirmation's terms.
  | Exclude<LibraryResolutionError, BoundToOtherLibrary>
  | ConfirmationRefused
  | InLibrary<MergeFailure>;

/** Why a merge fails once its Library is resolved. */
type MergeFailure = ContentServerError | NoBookFound | ConfirmationRefused;

/** Preview the merge `request` asks for, or apply the one its Confirmation accepted. */
export async function mergeBooks(
  ports: MergeBooksPorts,
  { targetId, sourceIds, library, confirmation }: MergeBooksRequest,
): Promise<Result<MergeReport, MergeBooksError>> {
  const named = mergeCallOf(targetId, sourceIds);
  if (!named.ok) return named;
  const { signer, clock, libraries } = ports;
  const call = named.value;
  return runConfirmationRoute(
    { signer, now: () => clock.now(), resolve: (request) => libraries.resolve(request) },
    // the change, not the ids: callDigest sorts those, and here the Target Book and the order count
    { purpose: "merge_books", call: callDigest(signer, { change: JSON.stringify(call) }), library, confirmation },
    {
      preview: (scope) => preview(ports, scope, call),
      declined: (libraryId) => ({ outcome: "declined", ...namedIn(ports, libraryId, call) }),
      confirm: ({ libraryId }, binding) => apply(ports, { libraryId, call, binding }),
    },
  );
}

/** What every report of `call` names. */
const namedIn = ({ settings }: Pick<MergeBooksPorts, "settings">, libraryId: string, call: MergeCall) => ({
  libraryId,
  ...call,
  link: webUiLink(settings.serverUrl, libraryId, call.targetId),
});

/** The Preview of the whole merge, with its signed Confirmation. */
async function preview(
  ports: MergeBooksPorts,
  { libraryId, issue }: RouteScope<"merge_books">,
  call: MergeCall,
): Promise<Result<MergePreview, MergeFailure>> {
  const ids = [call.targetId, ...call.sourceIds];
  const found = await ports.server.bookSummaries(libraryId, ids);
  if (!found.ok) return found;
  const [target, ...sources] = found.value;
  const missing = missingFrom(ids, found.value);
  // every id is a Book: without the Target Book or a Source Book there is no merge to show
  if (target === undefined || missing.length > 0) return err({ code: "book_not_found", ids: missing });
  const plan = await planOf(ports.server, libraryId, { target, sources });
  if (!plan.ok) return plan;
  const counts = await readAnnotationCounts(call.sourceIds, (bookId) =>
    ports.server.annotations(libraryId, { bookId }),
  );
  if (!counts.ok) return counts;
  return ok({
    outcome: "preview",
    ...namedIn(ports, libraryId, call),
    ...mergePreviewOf(target, sources, {
      plan: plan.value,
      annotations: counts.value,
      linkOf: (id) => webUiLink(ports.settings.serverUrl, libraryId, id),
    }),
    ...issue({ shape: "books", books: found.value }),
  });
}

/** The Books of a merge as read. */
interface MergeBooksRead {
  target: BookSummaryRecord;
  sources: readonly BookSummaryRecord[];
}

/** The plan of the merge; which Book has a cover is asked of Calibre, since no Book read says it. */
async function planOf(
  server: MergeBooksPorts["server"],
  libraryId: string,
  { target, sources }: MergeBooksRead,
): Promise<Result<MergePlan, ContentServerError>> {
  const covered = async (id: number): Promise<Result<boolean, ContentServerError>> => {
    const without = await server.search(libraryId, withoutCoverQuery(id), { offset: 0, limit: 0 });
    return without.ok ? ok(without.value.total === 0) : without;
  };
  const own = await covered(target.id);
  if (!own.ok) return own;
  if (own.value) return ok(mergePlan(target, sources, null));
  for (const { id } of sources) {
    // Sequential on purpose: the first Source Book with a cover gives it, and most merges have one Source Book.
    const has = await covered(id);
    if (!has.ok) return has;
    if (has.value) return ok(mergePlan(target, sources, id));
  }
  return ok(mergePlan(target, sources, null));
}

/** The accepted merge: re-read, refuse when a Book changed since the Preview, else run the plan's steps. */
async function apply(
  ports: MergeBooksPorts,
  { libraryId, call, binding }: { libraryId: string; call: MergeCall; binding: BooksBinding },
): Promise<Result<MergeReport, MergeFailure>> {
  const found = await ports.server.bookSummaries(libraryId, [call.targetId, ...call.sourceIds]);
  if (!found.ok) return found;
  const held = heldSince(ports.signer, binding, { found: found.value.length, books: found.value });
  if (held !== "held") return err(held);
  const [target, ...sources] = found.value;
  // unreachable: the binding holds every Book of the call, so a missing one is not "held"
  if (target === undefined) return err({ code: "book_not_found", ids: [call.targetId] });
  const plan = await planOf(ports.server, libraryId, { target, sources });
  if (!plan.ok) return plan;
  const done: MergeStep[] = [];
  const report = namedIn(ports, libraryId, call);
  for (const step of mergeSteps(plan.value)) {
    const written = await runStep(ports, { libraryId, targetId: call.targetId }, step);
    if (written.ok) done.push(step);
    // Nothing written yet: a plain failure. Else what was done is the answer (ADR-0043).
    else if (done.length === 0) return written;
    else return ok({ outcome: "stopped", ...report, steps: done, failed: { step, error: written.error } });
  }
  return ok({ outcome: "merged", ...report, steps: done });
}

/** One step of the merge: what it copies is read from its Source Book, then written once. */
async function runStep(
  { server, writes }: MergeBooksPorts,
  { libraryId, targetId: bookId }: { libraryId: string; targetId: number },
  step: MergeStep,
): Promise<Result<unknown, ContentServerError>> {
  switch (step.step) {
    case "format": {
      const { format, sourceId } = step;
      const file = await server.formatFile(libraryId, sourceId, format);
      return file.ok ? writes.addFormat({ libraryId, bookId, format, bytes: file.value }) : file;
    }
    case "fields": {
      const { changes, coverFrom } = step;
      if (coverFrom === null) return writes.setFields({ libraryId, bookId, changes });
      const cover = await server.cover(libraryId, coverFrom);
      return cover.ok ? writes.setFields({ libraryId, bookId, changes, cover: cover.value }) : cover;
    }
    case "trash":
      return writes.deleteBooks(libraryId, step.bookIds);
  }
}

/** mergeBooks bound to its ports: what the tool injects (ADR-0021). */
export type MergeBooks = (request: MergeBooksRequest) => Promise<Result<MergeReport, MergeBooksError>>;

/** Binds mergeBooks to its ports; the Write module calls it through provideOverPorts. */
export const createMergeBooks =
  (ports: MergeBooksPorts): MergeBooks =>
  (request) =>
    mergeBooks(ports, request);

/** DI token for {@link MergeBooks}. */
export const MERGE_BOOKS = Symbol("MergeBooks");
