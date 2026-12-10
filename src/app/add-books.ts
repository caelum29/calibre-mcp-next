// Use-case: add local files as new Books (calibre_add_books, #33). Per file, before any upload: the
// path must be inside an add root, then the embedded metadata, an ISBN from the first pages and a
// title from the file name make the probe, and the Library (and this call's earlier files) is
// searched for a duplicate. A duplicate is not uploaded. A new file goes up once through add-book
// (ADR-0025); when Calibre stored worse metadata than the probe, one set-fields fixes it.
import { pickSkippedMatch } from "../domain/book/add-probe.js";
import {
  candidateOf,
  duplicateQueries,
  findDuplicates,
  titleQuery,
  type DuplicateMatch,
} from "../domain/book/duplicate-check.js";
import { ISBN_SCAN_BOUND, probeFile, type FileProbe } from "../domain/book/file-probe.js";
import type { CandidateBook } from "../domain/book/normalize.js";
import type { ExtractionError } from "../domain/book-text/extraction-error.js";
import type { ContentServerError } from "../domain/content-server/content-server-error.js";
import { err, ok, type Result } from "../domain/kernel/result.js";
import {
  metadataFixes,
  type AddBooksReport,
  type AddedFile,
  type AddRefusal,
  type FileOutcome,
} from "../domain/write/add-books.js";
import type { AddBooksInputError, FolderRefusal } from "../domain/write/add-folder.js";
import type { FieldChanges } from "../domain/write/field-values.js";
import type { NamedBook } from "../domain/write/upload.js";
import type { ContentServer, ContentServerWrites } from "./ports/content-server.js";
import type { MetadataReader, TextExtractor } from "./ports/converters.js";
import type { LibraryResolver, UnboundResolutionError } from "./ports/library-resolver.js";
import type { LocalFile, LocalFiles } from "./ports/local-files.js";

/** Why a call adds nothing: its Library, its folder, or its input. */
export type AddBooksError = UnboundResolutionError | FolderRefusal | AddBooksInputError;

/** The ports addBooks reads and writes through. */
export interface AddBooksPorts {
  server: ContentServer;
  writes: ContentServerWrites;
  libraries: LibraryResolver;
  files: LocalFiles;
  extractor: TextExtractor;
  metadata: MetadataReader;
}

/** One call: the files, their Library, and whether a duplicate is uploaded anyway. */
export interface AddBooksRequest {
  /** Local paths, each inside an add root; exactly one of `paths` and `folder`. */
  paths?: readonly string[] | undefined;
  /** A folder that is an add root or inside one: its ebook files are added (ADR-0047). */
  folder?: string | undefined;
  /** Library ID or display name; omitted = the only Library, refused while more are served (ADR-0026). */
  library?: string | undefined;
  /** Upload a file even when the Library holds the same Book; Calibre's own check is off too. */
  allowDuplicate: boolean;
}

/** Add each file of `request`, and report one outcome per file. */
export async function addBooks(
  ports: AddBooksPorts,
  request: AddBooksRequest,
): Promise<Result<AddBooksReport, AddBooksError>> {
  // A write may not fall back on the Default Library while more than one is served (ADR-0026).
  const library = await ports.libraries.resolve({ requested: request.library, purpose: "write" });
  if (!library.ok) return library;
  const call: AddCall = { ports, libraryId: library.value, allowDuplicate: request.allowDuplicate, added: [] };
  const files: FileOutcome[] = [];
  // One file after another: a later file is checked against the Books the earlier ones added (#341).
  for (const path of request.paths ?? []) files.push(await addOne(call, path));
  return ok({ libraryId: library.value, files });
}

/** One call's state: its ports and Library, and the Books its files added so far. */
interface AddCall {
  ports: AddBooksPorts;
  libraryId: string;
  allowDuplicate: boolean;
  added: CandidateBook[];
}

const refused = (path: string, error: AddRefusal): FileOutcome => ({ outcome: "refused", path, error });

/** One file: its path checked, read, checked for a duplicate, then uploaded. */
async function addOne(call: AddCall, path: string): Promise<FileOutcome> {
  // The add roots are checked before any byte of the file is read.
  const opened = await call.ports.files.open(path);
  if (!opened.ok) return refused(path, opened.error);
  const probe = await probeOf(call.ports, opened.value);
  if (!probe.ok) return refused(path, probe.error);
  if (!call.allowDuplicate) {
    const duplicate = await duplicateOf(call, probe.value);
    if (!duplicate.ok) return refused(path, duplicate.error);
    if (duplicate.value) {
      const { of, reason } = duplicate.value;
      return { outcome: "duplicate", path, title: probe.value.title, duplicateOf: of, reason };
    }
  }
  return upload(call, { path, file: opened.value, probe: probe.value });
}

// the bound of the ISBN scan is shared with calibre_find_isbn, so it lives in the domain (ADR-0019)
export { ISBN_SCAN_BOUND } from "../domain/book/file-probe.js";

/** The file's format as Calibre and the converters name it: its extension, lower case. */
const formatOf = (name: string): string => (name.includes(".") ? (name.split(".").pop() ?? "") : "").toLowerCase();

/**
 * The probe of a file: its embedded metadata and the ISBN of its text. Calibre adds any bytes it is
 * given (#31), so a file the converter finds damaged is refused here.
 */
async function probeOf(
  ports: AddBooksPorts,
  file: LocalFile,
): Promise<Result<FileProbe, Extract<ExtractionError, { code: "file_corrupted" }>>> {
  const formatFile = { format: formatOf(file.name), bytes: file.bytes };
  const [embedded, text] = await Promise.all([
    ports.metadata.read(formatFile),
    ports.extractor.extract(formatFile, undefined, ISBN_SCAN_BOUND),
  ]);
  if (!text.ok && text.error.code === "file_corrupted") return err(text.error);
  // No text (a scanned PDF, no converter, the scan out of time) only means no ISBN: the title still comes from the name.
  return ok(probeFile({ fileName: file.name, embedded, text: text.ok ? text.value.text : undefined }));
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

/** Hits per search: a real duplicate of one title is a handful of Books at most. */
const HITS_PER_QUERY = 20;

/** The Books the searches find, read whole, each once. */
async function candidates(
  call: AddCall,
  queries: readonly string[],
): Promise<Result<CandidateBook[], ContentServerError>> {
  const { server } = call.ports;
  const ids = new Set<number>();
  for (const query of queries) {
    const page = await server.search(call.libraryId, query, { offset: 0, limit: HITS_PER_QUERY });
    if (!page.ok) return page;
    for (const id of page.value.bookIds) ids.add(id);
  }
  const books: CandidateBook[] = [];
  for (const id of ids) {
    const book = await server.book(call.libraryId, id);
    if (!book.ok) return book;
    if (book.value) books.push(candidateOf(book.value));
  }
  return ok(books);
}

/** A file that passed the checks, on its way to the Content Server. */
interface Upload {
  path: string;
  file: LocalFile;
  probe: FileProbe;
}

/** Send the file once (ADR-0025) and say what Calibre made of it. */
async function upload(call: AddCall, { path, file, probe }: Upload): Promise<FileOutcome> {
  const { writes } = call.ports;
  const sent = await writes.addBook(call.libraryId, { name: file.name, bytes: file.bytes }, call.allowDuplicate);
  if (!sent.ok) {
    // No answer: one read cannot tell this file's Book from an earlier copy, so it stays unconfirmed.
    return sent.error.code === "write_unconfirmed" ? { outcome: "unconfirmed", path } : refused(path, sent.error);
  }
  const answer = sent.value;
  if (!answer.added) return calibreDuplicate(call, path, answer);
  return added(call, { path, bookId: answer.bookId, title: answer.title, probe });
}

/**
 * Calibre's own title+author check refused the file (#555): the result names the one Library Book
 * whose title equals the one Calibre read, or none when it cannot tell which.
 */
async function calibreDuplicate(call: AddCall, path: string, answer: NamedBook): Promise<FileOutcome> {
  const query = titleQuery(answer.title);
  const found = query === undefined ? ok([]) : await candidates(call, [query]);
  // A failed lookup only loses the Book id, never the duplicate outcome.
  const match = found.ok ? pickSkippedMatch(answer.title, found.value) : undefined;
  const duplicateOf = match === undefined ? [] : [match];
  return { outcome: "duplicate", path, title: answer.title, duplicateOf, reason: "calibre" };
}

/** A Book Calibre added, before its metadata is checked. */
interface NewBook {
  path: string;
  bookId: number;
  /** As Calibre's answer gives it. */
  title: string;
  probe: FileProbe;
}

/** What the metadata fix did: the Fields it set and the title after it, or the code it failed with. */
type Fix = Pick<AddedFile, "title" | "fixed" | "fixFailed">;

/** One set-fields with `fixes`, when there are any; `title` is the Book's title before it. */
async function fix(
  call: AddCall,
  bookId: number,
  { fixes, title }: { fixes: FieldChanges; title: string },
): Promise<Fix> {
  if (Object.keys(fixes).length === 0) return { title, fixed: [] };
  const sent = await call.ports.writes.setFields({ libraryId: call.libraryId, bookId, changes: fixes });
  // The Book is added either way; the model learns the fix did not land.
  if (!sent.ok) return { title, fixed: [], fixFailed: sent.error.code };
  return { title: typeof fixes["title"] === "string" ? fixes["title"] : title, fixed: Object.keys(fixes) };
}

/** The added outcome, after one set-fields when Calibre stored worse metadata than the probe. */
async function added(call: AddCall, { path, bookId, title, probe }: NewBook): Promise<AddedFile> {
  const read = await call.ports.server.book(call.libraryId, bookId);
  const stored = read.ok ? read.value : undefined;
  const fixes = stored ? metadataFixes(stored, probe) : {};
  const outcome: AddedFile = {
    outcome: "added",
    path,
    bookId,
    ...(await fix(call, bookId, { fixes, title: stored?.title ?? title })),
  };
  // The file's ISBN counts for this call's later files even when the fix did not land.
  const identifiers: CandidateBook["identifiers"] = { ...stored?.identifiers };
  if (probe.isbn !== undefined) identifiers.isbn = probe.isbn;
  call.added.push({ id: bookId, title: outcome.title, authors: stored?.authors ?? [], identifiers });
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
