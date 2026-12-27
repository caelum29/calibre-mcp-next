// Use-case: merge Source Books into a Target Book (calibre_merge_books, ADR-0043): the Preview, or, once confirmed and
// if no Book changed since, the missing Formats, the Fields with the cover, the Data files, and the Source Books to the trash last. A
// step without a good answer is checked by one read (ADR-0027); one not done stops the rest. Domain + ports only.
import type { BookSummaryRecord, CustomField } from "../domain/book/book.js";
import { webUiLink } from "../domain/book/book-details.js";
import { DATA_FILES_LISTED_SINCE, DATA_FILES_SINCE, withoutCoverQuery } from "../domain/book/book-files.js";
import { isKnownOlder } from "../domain/content-server/calibre-version.js";
import type { ContentServerError } from "../domain/content-server/content-server-error.js";
import { readAnnotationCounts } from "../domain/curation/book-facts.js";
import { err, ok, type Result } from "../domain/kernel/result.js";
import type { InLibrary } from "../domain/library/in-library.js";
import type { BoundToOtherLibrary } from "../domain/library/library-choice.js";
import {
  holdsStep,
  leavesOutFixedValue,
  mayBeWritten,
  mergeCallOf,
  mergePlan,
  mergePreviewOf,
  mergeSteps,
  sendOrder,
  type DoneStep,
  type FailedStep,
  type MergeCall,
  type MergeInvalid,
  type MergePlan,
  type MergePreview,
  type MergeReport,
  type MergeStep,
  type UnconfirmedStep,
} from "../domain/write/book-merge.js";
import { ratingColumnsOf } from "../domain/write/book-update.js";
import { callDigest, heldSince, type BooksBinding, type ConfirmationRefused } from "../domain/write/confirmation.js";
import { runConfirmationRoute, type ConfirmationAnswer, type RouteScope } from "../domain/write/confirmation-route.js";
import type { NoBookFound } from "../domain/write/removal.js";
import { listsFile, planDataFiles, type HeldDataFile } from "../domain/write/merge-data-files.js";
import { missingFrom } from "../domain/write/report-lines.js";
import type { ContentServer, ContentServerWrites } from "./ports/content-server.js";
import type { LibraryResolutionError, LibraryResolver } from "./ports/library-resolver.js";
import type { Clock, Settings, Signer } from "./ports/runtime.js";

/** The ports mergeBooks reads, writes and signs through. */
export interface MergeBooksPorts {
  server: Pick<
    ContentServer,
    "annotations" | "bookSummaries" | "cover" | "dataFile" | "dataFiles" | "formatFile" | "libraryInfo" | "search"
  >;
  writes: Pick<ContentServerWrites, "addDataFile" | "addFormat" | "deleteBooks" | "setFields">;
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

/** Every way a merge can fail before any step is done; after the Library is resolved, a failure names it (#138). */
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
  const plan = await planOf(ports, libraryId, { target, sources });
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

/** Whether a Book has a cover, asked of Calibre's search, since no Book read says it. */
async function hasCover(
  server: Pick<ContentServer, "search">,
  libraryId: string,
  id: number,
): Promise<Result<boolean, ContentServerError>> {
  const without = await server.search(libraryId, withoutCoverQuery(id), { offset: 0, limit: 0 });
  return without.ok ? ok(without.value.total === 0) : without;
}

/** The Source Book whose cover the Target Book takes, or that it has its own. */
async function coverOf(
  server: Pick<ContentServer, "search">,
  libraryId: string,
  { target, sources }: MergeBooksRead,
): Promise<Result<Pick<MergePlan, "coverFrom" | "hasCover">, ContentServerError>> {
  const own = await hasCover(server, libraryId, target.id);
  if (!own.ok) return own;
  if (own.value) return ok({ coverFrom: null, hasCover: true });
  for (const { id } of sources) {
    // One at a time: the first Source Book with a cover ends the search, so the rest cost no request.
    const has = await hasCover(server, libraryId, id);
    if (!has.ok) return has;
    if (has.value) return ok({ coverFrom: id });
  }
  return ok({ coverFrom: null });
}

/** The Data files of these Books, in their order. */
async function dataFilesOf(
  server: Pick<ContentServer, "dataFiles">,
  libraryId: string,
  books: readonly BookSummaryRecord[],
): Promise<Result<HeldDataFile[], ContentServerError>> {
  const held: HeldDataFile[] = [];
  for (const { id: bookId } of books) {
    // Sequential on purpose: one request at a time on the Content Server.
    const listed = await server.dataFiles(libraryId, bookId);
    if (!listed.ok) return listed;
    held.push(...listed.value.map((file) => ({ ...file, bookId })));
  }
  return ok(held);
}

/** Where the Source Books' Data files go; a Calibre too old to add them is refused only when there are some. */
async function dataFilePlan(
  { server, settings }: Pick<MergeBooksPorts, "server" | "settings">,
  libraryId: string,
  { target, sources }: MergeBooksRead,
): Promise<Result<Pick<MergePlan, "dataFiles" | "dataFilesUnread">, ContentServerError>> {
  const info = await server.libraryInfo();
  if (!info.ok) return info;
  const { calibreVersion } = info.value;
  if (isKnownOlder(calibreVersion, DATA_FILES_LISTED_SINCE)) return ok({ dataFiles: [], dataFilesUnread: true });
  const given = await dataFilesOf(server, libraryId, sources);
  if (!given.ok) return given;
  if (given.value.length === 0) return ok({ dataFiles: [] });
  if (isKnownOlder(calibreVersion, DATA_FILES_SINCE)) {
    return err({ code: "calibre_too_old", retryable: false, url: settings.serverUrl, needed: DATA_FILES_SINCE });
  }
  const own = await dataFilesOf(server, libraryId, [target]);
  if (!own.ok) return own;
  const bytesOf = ({ bookId, name }: HeldDataFile) => server.dataFile(libraryId, bookId, name);
  const moves = await planDataFiles(own.value, given.value, async (a, b) => {
    const [first, second] = [await bytesOf(a), await bytesOf(b)];
    if (!first.ok) return first;
    return second.ok ? ok(sameBytes(first.value, second.value)) : second;
  });
  return moves.ok ? ok({ dataFiles: moves.value }) : moves;
}

const sameBytes = (a: Uint8Array, b: Uint8Array): boolean =>
  a.length === b.length && a.every((byte, i) => byte === b[i]);

/** The plan of the merge. */
async function planOf(
  ports: Pick<MergeBooksPorts, "server" | "settings">,
  libraryId: string,
  read: MergeBooksRead,
): Promise<Result<MergePlan, ContentServerError>> {
  const cover = await coverOf(ports.server, libraryId, read);
  if (!cover.ok) return cover;
  const files = await dataFilePlan(ports, libraryId, read);
  if (!files.ok) return files;
  return ok({ ...mergePlan(read.target, read.sources, cover.value.coverFrom), ...cover.value, ...files.value });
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
  const plan = await planOf(ports, libraryId, { target, sources });
  if (!plan.ok) return plan;
  const report = namedIn(ports, libraryId, call);
  const steps = mergeSteps(plan.value);
  const done: DoneStep[] = [];
  for (const [index, step] of steps.entries()) {
    const end = await settleStep(ports, { libraryId, targetId: target.id, columns: target.customFields }, step);
    if ("done" in end) done.push(end.done);
    // Nothing is written, so the failure is the answer. An unconfirmed first step may be written: it is reported.
    else if ("failed" in end && done.length === 0) return err(end.failed.error);
    else return ok({ outcome: "stopped", ...report, steps: done, ...end, notRun: steps.slice(index + 1) });
  }
  return ok({ outcome: "merged", ...report, steps: done });
}

/** The Target Book of a merge, in its Library. */
interface MergeTarget {
  libraryId: string;
  targetId: number;
  /** Its custom columns before the merge. */
  columns: readonly CustomField[];
}

/** How one step ended. */
type StepEnd = { done: DoneStep } | { failed: FailedStep } | { unconfirmed: UnconfirmedStep };

/** One step written once, and when it may be stored though no good answer came, checked by one read, which is not a retry (ADR-0027). */
async function settleStep(ports: MergeBooksPorts, at: MergeTarget, step: MergeStep): Promise<StepEnd> {
  const written = await runStep(ports, at, step);
  if (written.ok) return { done: step };
  const { error } = written;
  if (!mayBeWritten(error)) return { failed: { step, error } };
  const { landed, gone } = await readBack(ports.server, at, step);
  if (!landed) return { unconfirmed: { step, error, gone } };
  // an unreadable 2xx is an answer, so the report does not call it lost
  return { done: error.code === "write_unconfirmed" ? { ...step, confirmedByReRead: true } : step };
}

/** Whether the Library holds what `step` wrote, and which Source Books are gone; a failed read shows neither. */
async function readBack(
  server: Pick<ContentServer, "bookSummaries" | "dataFiles" | "search">,
  { libraryId, targetId }: MergeTarget,
  step: MergeStep,
): Promise<{ landed: boolean; gone: number[] }> {
  if (step.step === "trash") {
    const still = await server.bookSummaries(libraryId, step.bookIds);
    const gone = still.ok ? missingFrom(step.bookIds, still.value) : [];
    return { landed: gone.length === step.bookIds.length, gone };
  }
  if (step.step === "data_file") {
    const listed = await server.dataFiles(libraryId, targetId);
    return { landed: listed.ok && listsFile(listed.value, step), gone: [] };
  }
  if (step.step === "fields" && Object.keys(step.changes).length === 0) {
    const covered = await hasCover(server, libraryId, targetId);
    return { landed: covered.ok && covered.value, gone: [] };
  }
  const read = await server.bookSummaries(libraryId, [targetId]);
  const target = read.ok ? read.value[0] : undefined;
  return { landed: target !== undefined && holdsStep(target, step), gone: [] };
}

/** One step of the merge: what it copies is read from its Source Book, then written once. */
async function runStep(
  { server, writes, settings }: MergeBooksPorts,
  { libraryId, targetId: bookId, columns }: MergeTarget,
  step: MergeStep,
): Promise<Result<unknown, ContentServerError>> {
  // an answer that shows less than was sent: the one read decides, as for an answer that cannot be read
  const notShown = err({ code: "bad_response", retryable: false, url: settings.serverUrl, status: 200 } as const);
  switch (step.step) {
    case "format": {
      const { format, sourceId } = step;
      const file = await server.formatFile(libraryId, sourceId, format);
      return file.ok ? writes.addFormat({ libraryId, bookId, format, bytes: file.value }) : file;
    }
    case "fields": {
      const { coverFrom } = step;
      const cover = coverFrom === null ? ok(undefined) : await server.cover(libraryId, coverFrom);
      if (!cover.ok) return cover;
      const changes = sendOrder(step.changes);
      const stored = await writes.setFields({
        libraryId,
        bookId,
        changes,
        ratingColumns: ratingColumnsOf(columns),
        ...(cover.value && { cover: cover.value }),
      });
      return stored.ok && leavesOutFixedValue(columns, changes, stored.value) ? notShown : stored;
    }
    case "data_file": {
      const file = await server.dataFile(libraryId, step.sourceId, step.name);
      if (!file.ok) return file;
      const listed = await writes.addDataFile({ libraryId, bookId, name: step.as, bytes: file.value });
      return listed.ok && !listsFile(listed.value, step) ? notShown : listed;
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
