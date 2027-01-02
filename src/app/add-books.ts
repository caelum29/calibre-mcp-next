// Use-case: add local files as new Books (calibre_add_books, #33), named by paths or found by a
// Folder import's walk (ADR-0047). Per file, before any upload: the path must be inside an Add root,
// then the embedded metadata, an ISBN from the first pages and a title from the file name make the
// probe, and the Library (and this call's earlier files) is searched for a duplicate. A duplicate is
// not uploaded, nor is a folder's file holding an earlier one's bytes (domain/write/same-file.ts).
// A new file goes up once through add-book (ADR-0025); when Calibre stored worse metadata than the
// probe, one set-fields fixes it. A Folder import flags an added scan as no_text and runs in pages
// that end inside the client's timeout, each continued by a Cursor; a folder of more than 20 files
// first returns a Preview, and its one Confirmation rides in every Cursor (#574). After the client
// cancels, no further file is started or uploaded (#978); nobody reads that call's report.
import { pickSkippedMatch } from "../domain/book/add-probe.js";
import { searchedCandidates } from "../domain/book/duplicate-candidates.js";
import {
  duplicateQueries,
  findDuplicates,
  skippedBookQueries,
  type DuplicateMatch,
} from "../domain/book/duplicate-check.js";
import { ISBN_SCAN_BOUND, probeFile, type FileProbe } from "../domain/book/file-probe.js";
import type { CandidateBook } from "../domain/book/normalize.js";
import type { ExtractionError } from "../domain/book-text/extraction-error.js";
import { hasTextLayer } from "../domain/book-text/text-layer.js";
import type { ContentServerError } from "../domain/content-server/content-server-error.js";
import type { InvalidCursor } from "../domain/kernel/cursor.js";
import { err, ok, type Result } from "../domain/kernel/result.js";
import { refuseOtherRun, type AddCursorReason, type AddPosition } from "../domain/write/add-cursor.js";
import type { AddBooksReport, AddedFile, AddRefusal, FileOutcome } from "../domain/write/add-books.js";
import {
  addModeOf,
  type AddBooksInputError,
  type AddMode,
  type FolderFile,
  type FolderRefusal,
} from "../domain/write/add-folder.js";
import { filesAfter, folderReport, folderRunOf, oversizeRefusal, startsFile } from "../domain/write/add-page.js";
import {
  folderGate,
  readFolderConfirmation,
  type FolderAnswer,
  type FolderAsk,
  type FolderGate,
} from "../domain/write/add-confirmation.js";
import { OTHER_CALL, type ConfirmationRefused } from "../domain/write/confirmation.js";
import { settleAddedBook } from "../domain/write/added-book.js";
import type { AddedBookCalls, NewBook } from "../domain/write/added-book.js";
import { folderTags } from "../domain/write/folder-tags.js";
import { sameFileCheck } from "../domain/write/same-file.js";
import type { NamedBook } from "../domain/write/upload.js";
import type { CategoryItems } from "./ports/category-items.js";
import type { ContentServer, ContentServerWrites } from "./ports/content-server.js";
import type { MetadataReader, TextExtractor } from "./ports/converters.js";
import type { LibraryResolver, UnboundResolutionError } from "./ports/library-resolver.js";
import type { LocalFile, LocalFiles } from "./ports/local-files.js";
import type { Clock, Signer } from "./ports/runtime.js";

type AddBooksServer = Pick<ContentServer, "book" | "bookSummaries" | "search">;

/** Why a call adds nothing: its Library, its folder, its input, or its Cursor. */
export type AddBooksError =
  | UnboundResolutionError
  | FolderRefusal
  | AddBooksInputError
  | InvalidCursor<AddCursorReason>
  | ConfirmationRefused;

/** The ports addBooks reads and writes through. */
export interface AddBooksPorts {
  server: AddBooksServer;
  writes: ContentServerWrites;
  libraries: LibraryResolver;
  files: LocalFiles;
  extractor: TextExtractor;
  metadata: MetadataReader;
  /** Times a folder's page: no file is started after 40 s (ADR-0047). */
  clock: Clock;
  /** Signs the Confirmation of a folder over the limit (#574). */
  signer: Signer;
  /** The Library spelling of a folder tag (ADR-0039, #576). */
  items: CategoryItems;
}

/** One call: the files, their Library, and whether a duplicate is uploaded anyway. */
export interface AddBooksRequest {
  /** Local paths, each inside an Add root; exactly one of `paths` and `folder`. */
  paths?: readonly string[] | undefined;
  /** A folder that is an Add root or inside one: its ebook files are added, a Folder import (ADR-0047). */
  folder?: string | undefined;
  /** The Cursor of the previous page, to continue its folder; a later page needs nothing else. */
  cursor?: string | undefined;
  /** Library ID or display name; omitted = the only Library, refused while more are served (ADR-0026). */
  library?: string | undefined;
  /** Folder mode: give each added Book its parent folders inside the folder as tags (#576). */
  tagsFromFolders?: boolean | undefined;
  /** Upload a file even when the Library holds the same Book; Calibre's own check is off too. */
  allowDuplicate?: boolean | undefined;
  /** The Confirmation token of a folder's Preview and whether the human accepted it; absent = none given. */
  confirmation?: FolderAnswer | undefined;
  /** The tool call's signal: after a cancel no further file is started or uploaded (#978). */
  signal?: AbortSignal | undefined;
}

/** Add each file of `request`, and report one outcome per file. */
export async function addBooks(
  ports: AddBooksPorts,
  request: AddBooksRequest,
): Promise<Result<AddBooksReport, AddBooksError>> {
  // Exactly one of folder and paths, checked before anything is sent or read.
  const mode = addModeOf(request);
  if (!mode.ok) return mode;
  return mode.value.kind === "paths"
    ? addPaths(ports, { request, paths: mode.value.paths })
    : addFolder(ports, { request, mode: mode.value });
}

/** The call's state once its Library is resolved; a write never falls back on the Default Library while more than one is served (ADR-0026). */
async function startCall(
  ports: AddBooksPorts,
  { request, flagNoText }: { request: AddBooksRequest; flagNoText: boolean },
): Promise<Result<AddCall, UnboundResolutionError>> {
  const library = await ports.libraries.resolve({ requested: request.library, purpose: "write" });
  if (!library.ok) return library;
  const { allowDuplicate = false, signal } = request;
  return ok(newCall(ports, { libraryId: library.value, allowDuplicate, flagNoText, signal }));
}

const newCall = (ports: AddBooksPorts, call: Omit<AddCall, "ports" | "added">): AddCall => ({
  ports,
  ...call,
  added: [],
});

/** The files a call names, in the order given. */
async function addPaths(
  ports: AddBooksPorts,
  { request, paths }: { request: AddBooksRequest; paths: readonly string[] },
): Promise<Result<AddBooksReport, AddBooksError>> {
  const call = await startCall(ports, { request, flagNoText: false });
  if (!call.ok) return call;
  const files: FileOutcome[] = [];
  // One file after another: a later file is checked against the Books the earlier ones added (#341).
  for (const path of paths) {
    const outcome = await addOne(call.value, path);
    if (!outcome) break;
    files.push(outcome);
  }
  return ok({ libraryId: call.value.libraryId, files });
}

/**
 * One page of a Folder import (ADR-0047): the ebook files the walk found after the Cursor's position,
 * each through the same pipeline as a path. The folder is walked before anything is sent, so its
 * refusals need no Content Server; a folder of more than 20 files uploads nothing before its Confirmation.
 */
async function addFolder(
  ports: AddBooksPorts,
  { request, mode }: { request: AddBooksRequest; mode: Exclude<AddMode, { kind: "paths" }> },
): Promise<Result<AddBooksReport, AddBooksError>> {
  // the client's timeout counts the whole call, so the page's time starts before the walk
  const startedAt = ports.clock.now();
  const run = folderRunOf(mode);
  if (!run.ok) return run;
  const { folder, before } = run.value;
  const listing = await ports.files.walk(folder);
  if (!listing.ok) return listing;
  const otherRun = before && refuseOtherRun(before, { ...repeatedBy(request), folder: listing.value.realPath });
  if (otherRun) return err(otherRun);
  const options = { run: run.value, listing: listing.value, ...optionsOf(request, before) };
  const ask = { signer: ports.signer, now: startedAt, ...options };
  const gate = await humanGate(ports, { ...ask, answer: request.confirmation }, request.library ?? before?.libraryId);
  if (!gate.ok) return gate;
  if ("report" in gate.value) return ok(gate.value.report);
  const { libraryId, confirmation } = gate.value;
  const { allowDuplicate, tagsFromFolders } = options;
  const otherLibrary = before && refuseOtherRun(before, { libraryId });
  if (otherLibrary) return err(otherLibrary);
  const { signal } = request;
  const call = newCall(ports, { libraryId, allowDuplicate, flagNoText: true, tagsFromFolders, signal });
  const rest = filesAfter(listing.value.files, before?.after);
  const files = await addPage(call, { rest, all: listing.value.files, startedAt });
  const left = rest.length - files.length;
  const done = { libraryId, ...options, files, left, confirmation };
  return ok(folderReport(done));
}

/** The options a call names, for its Cursor to be checked against. */
const repeatedBy = ({ allowDuplicate, tagsFromFolders }: AddBooksRequest) => ({ allowDuplicate, tagsFromFolders });

/** The run's options: what the call names, else what its Cursor holds, else off. */
const optionsOf = (request: AddBooksRequest, before: AddPosition | undefined) => ({
  allowDuplicate: request.allowDuplicate ?? before?.allowDuplicate ?? false,
  tagsFromFolders: request.tagsFromFolders ?? before?.tagsFromFolders ?? false,
});

/** What a page is taken from: the folder's files still to do, all of its files, and when the call started. */
interface PageInput {
  rest: readonly FolderFile[];
  all: readonly FolderFile[];
  startedAt: number;
}

/** One page: the files left in turn while the page has time, each outcome under its path relative to the folder. */
async function addPage(call: AddCall, { rest, all, startedAt }: PageInput): Promise<FileOutcome[]> {
  const sameFileIn = sameFileCheck(all, async (path) => {
    const opened = await call.ports.files.open(path);
    return opened.ok ? opened.value.bytes : undefined;
  });
  const taken: FileOutcome[] = [];
  for (const file of rest) {
    if (!startsFile(taken.length, call.ports.clock.now() - startedAt)) break;
    // a file over the upload limit is refused unread
    const inFolder: InFolder = {
      twinOf: (bytes) => sameFileIn(file, bytes),
      tags: call.tagsFromFolders ? folderTags(file.relativePath) : [],
    };
    const outcome = oversizeRefusal(file) ?? (await addOne(call, file.path, inFolder));
    if (!outcome) break;
    taken.push({ ...outcome, path: file.relativePath });
  }
  return taken;
}

/**
 * Where a folder call stands with the human (#574): its Confirmation read, its Library resolved (a
 * Confirmation names its Library, so the confirming call counts as naming it, ADR-0026), then the run,
 * the human's no, the Preview, or a refusal.
 */
async function humanGate(
  ports: AddBooksPorts,
  ask: FolderAsk,
  requested: string | undefined,
): Promise<Result<FolderGate, AddBooksError>> {
  const binding = readFolderConfirmation(ask);
  if (!binding.ok) return binding;
  const boundLibraryId = binding.value?.libraryId;
  const library = await ports.libraries.resolve({ requested, boundLibraryId, purpose: "write" });
  if (!library.ok) return library.error.code === "bound_to_other_library" ? err(OTHER_CALL) : err(library.error);
  return folderGate(ask, { libraryId: library.value, binding: binding.value });
}

/** One call's state: its ports and Library, and the Books its files added so far. */
interface AddCall {
  ports: AddBooksPorts;
  libraryId: string;
  allowDuplicate: boolean;
  /** A Folder import flags an added PDF with no text (ADR-0047); a call with paths does not. */
  flagNoText: boolean;
  /** A Folder import with tags_from_folders (#576). */
  tagsFromFolders?: boolean;
  /** The tool call's signal (#978). */
  signal: AbortSignal | undefined;
  added: CandidateBook[];
}

const refused = (path: string, error: AddRefusal): FileOutcome => ({ outcome: "refused", path, error });

/** What a folder adds to one file's handling: its earlier twin, and the tags of its parent folders. */
interface InFolder {
  twinOf: (bytes: Uint8Array<ArrayBuffer>) => Promise<string | undefined>;
  tags: readonly string[];
}

/**
 * One file: its path checked, read, checked for a duplicate, then uploaded. A folder's file is checked
 * for a twin first, so a same_file costs no text scan and no search. Undefined = the call was
 * cancelled before the file was uploaded (#978).
 */
async function addOne(call: AddCall, path: string, inFolder?: InFolder): Promise<FileOutcome | undefined> {
  if (call.signal?.aborted) return undefined;
  // The Add roots are checked before any byte of the file is read.
  const opened = await call.ports.files.open(path);
  if (!opened.ok) return refused(path, opened.error);
  const sameAs = await inFolder?.twinOf(opened.value.bytes);
  if (sameAs !== undefined) return { outcome: "same_file", path, sameAs };
  const probed = await probeOf(call, opened.value);
  if (!probed.ok) return refused(path, probed.error);
  const { probe } = probed.value;
  if (!call.allowDuplicate) {
    const duplicate = await duplicateOf(call, probe);
    if (!duplicate.ok) return refused(path, duplicate.error);
    if (duplicate.value) {
      const { of, reason } = duplicate.value;
      return { outcome: "duplicate", path, title: probe.title, duplicateOf: of, reason };
    }
  }
  // the cancel may have come while the file was read, converted or searched for
  if (call.signal?.aborted) return undefined;
  return upload(call, { path, file: opened.value, folderTags: inFolder?.tags, ...probed.value });
}

// the bound of the ISBN scan is shared with calibre_find_isbn, so it lives in the domain (ADR-0019)
export { ISBN_SCAN_BOUND } from "../domain/book/file-probe.js";

/** The file's format as Calibre and the converters name it: its extension, lower case. */
const formatOf = (name: string): string => (name.includes(".") ? (name.split(".").pop() ?? "") : "").toLowerCase();

/** A file's probe, and whether its first pages gave no text layer. */
interface Probed {
  probe: FileProbe;
  noText: boolean;
}

/**
 * The probe of a file: its embedded metadata and the ISBN of its text. Calibre adds any bytes it is
 * given (#31), so a file the converter finds damaged is refused here.
 */
async function probeOf(
  { ports, signal }: AddCall,
  file: LocalFile,
): Promise<Result<Probed, Extract<ExtractionError, { code: "file_corrupted" }>>> {
  const formatFile = { format: formatOf(file.name), bytes: file.bytes };
  const [embedded, text] = await Promise.all([
    ports.metadata.read(formatFile, signal),
    ports.extractor.extract(formatFile, signal, ISBN_SCAN_BOUND),
  ]);
  if (!text.ok && text.error.code === "file_corrupted") return err(text.error);
  // No text (a scanned PDF, no converter, the scan out of time) only means no ISBN: the title still comes from the name.
  const probe = probeFile({ fileName: file.name, embedded, text: text.ok ? text.value.text : undefined });
  // Only a converted PDF with too little text is a scan; a failed conversion tells nothing.
  const noText = formatFile.format === "pdf" && text.ok && !hasTextLayer("pdf", text.value.text);
  return ok({ probe, noText });
}

/** The Library Books, and this call's own, that the file duplicates. */
async function duplicateOf(
  call: AddCall,
  probe: FileProbe,
): Promise<Result<DuplicateMatch | undefined, ContentServerError>> {
  const found = await candidates(call, duplicateQueries(probe));
  if (!found.ok) return found;
  return ok(findDuplicates(probe, [...call.added, ...found.value]));
}

/** The Books the searches find in the call's Library. */
const candidates = ({ ports: { server }, libraryId }: AddCall, queries: readonly string[]) =>
  searchedCandidates(queries, {
    search: (query, page) => server.search(libraryId, query, page),
    summaries: (ids) => server.bookSummaries(libraryId, ids),
  });

/** A file that passed the checks, on its way to the Content Server. */
interface Upload extends Probed {
  path: string;
  file: LocalFile;
  folderTags: readonly string[] | undefined;
}

/** Send the file once (ADR-0025) and say what Calibre made of it. */
async function upload(call: AddCall, { file, ...checked }: Upload): Promise<FileOutcome> {
  const { writes } = call.ports;
  const { path } = checked;
  const sent = await writes.addBook(call.libraryId, { name: file.name, bytes: file.bytes }, call.allowDuplicate);
  if (!sent.ok) {
    // No answer: one read cannot tell this file's Book from an earlier copy, so it stays unconfirmed.
    return sent.error.code === "write_unconfirmed" ? { outcome: "unconfirmed", path } : refused(path, sent.error);
  }
  const answer = sent.value;
  if (!answer.added) return calibreDuplicate(call, path, answer);
  return added(call, { ...checked, bookId: answer.bookId, title: answer.title });
}

/**
 * Calibre's own title+author check refused the file (#555): the result names the one Library Book
 * whose title equals the one Calibre read, or none when it cannot tell which.
 */
async function calibreDuplicate(call: AddCall, path: string, answer: NamedBook): Promise<FileOutcome> {
  const found = await candidates(call, skippedBookQueries(answer.title));
  // A failed lookup only loses the Book id, never the duplicate outcome.
  const match = found.ok ? pickSkippedMatch(answer.title, found.value) : undefined;
  const duplicateOf = match === undefined ? [] : [match];
  return { outcome: "duplicate", path, title: answer.title, duplicateOf, reason: "calibre" };
}

/** The calls on the Library that settle a new Book's metadata. */
const addedBookCalls = ({ ports: { server, writes, items }, libraryId }: AddCall): AddedBookCalls => ({
  spellingOf: async (name) => {
    const found = await items.lookup(libraryId, { field: "tags", name });
    return found.ok ? ok(found.value.spelling) : found;
  },
  read: (bookId) => server.book(libraryId, bookId),
  write: (bookId, changes) => writes.setFields({ libraryId, bookId, changes }),
});

/** The added outcome, its metadata settled; the Book counts for this call's later files. */
async function added(call: AddCall, { noText, ...book }: NewBook & { noText: boolean }): Promise<AddedFile> {
  const { outcome, stored } = await settleAddedBook(addedBookCalls(call), book);
  // the server sets no tag for a scan: the agent may propose one to the human (ADR-0047)
  if (call.flagNoText && noText) outcome.noText = true;
  // The file's ISBN counts for this call's later files even when the fix did not land.
  const identifiers: CandidateBook["identifiers"] = { ...stored?.identifiers };
  if (book.probe.isbn !== undefined) identifiers.isbn = book.probe.isbn;
  call.added.push({ id: book.bookId, title: outcome.title, authors: stored?.authors ?? [], identifiers });
  return outcome;
}

/** addBooks bound to its ports: what the tool injects (ADR-0021). */
export type AddBooks = (request: AddBooksRequest) => Promise<Result<AddBooksReport, AddBooksError>>;

/** Binds addBooks to its ports; the Write module calls it through provideOverPorts. */
export const createAddBooks =
  (ports: AddBooksPorts): AddBooks =>
  (request) =>
    addBooks(ports, request);

/** DI token for {@link AddBooks}. */
export const ADD_BOOKS = Symbol("AddBooks");
