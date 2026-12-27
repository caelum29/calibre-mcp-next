// The Data files of a Book merge (#495, ADR-0043): which Calibre can merge them, where each file of a Source Book goes
// (its own name, a new one when another file has that name, or nowhere when the Target Book has the same file), and what
// a Confirmation binds of them. Pure: the use-case hands in the calls that list a Book's Data files and read one.
import { DATA_FILES_LISTED_SINCE, DATA_FILES_SINCE, type DataFile } from "../book/book-files.js";
import { isKnownOlder, type CalibreVersionInfo } from "../content-server/calibre-version.js";
import type { ContentServerError } from "../content-server/content-server-error.js";
import { err, ok, type Result } from "../kernel/result.js";
import type { ConfirmationSigner } from "./confirmation.js";

/** Where one Data file of a Source Book goes. */
export interface DataFileMove {
  name: string;
  sourceId: number;
  /** In bytes. */
  size: number;
  action: "moves" | "already_there";
  /** Its name on the Target Book. */
  as: string;
}

/** One Data file and the Book it is read from. */
interface HeldDataFile extends DataFile {
  bookId: number;
}

/** A call of the use-case that lists a Book's Data files. */
type ListFiles = (bookId: number) => Promise<Result<readonly DataFile[], ContentServerError>>;

/** A call of the use-case that reads one Data file. */
type ReadFile = (bookId: number, name: string) => Promise<Result<Uint8Array, ContentServerError>>;

/** The Data files a merge moves and the ones it must not overwrite, as listed. */
export interface MergeFiles {
  /** The Source Books' files, in merge order. */
  given: HeldDataFile[];
  /** The Target Book's; not read when no Source Book has any. */
  own: HeldDataFile[];
  /** Calibre does not list Data files, so none is known. */
  unread?: true;
}

/** The Content Server the files are on. */
interface ServerFacts {
  url: string;
  calibreVersion: CalibreVersionInfo;
}

/** The Data files of the Books of a merge; a Calibre too old to add them is refused only when a Source Book has some. */
export async function readMergeFiles(
  { url, calibreVersion }: ServerFacts,
  { targetId, sourceIds }: { targetId: number; sourceIds: readonly number[] },
  list: ListFiles,
): Promise<Result<MergeFiles, ContentServerError>> {
  if (isKnownOlder(calibreVersion, DATA_FILES_LISTED_SINCE)) return ok({ given: [], own: [], unread: true });
  const given = await filesOf(sourceIds, list);
  if (!given.ok) return given;
  if (given.value.length === 0) return ok({ given: [], own: [] });
  if (isKnownOlder(calibreVersion, DATA_FILES_SINCE)) {
    return err({ code: "calibre_too_old", retryable: false, url, needed: DATA_FILES_SINCE });
  }
  const own = await filesOf([targetId], list);
  return own.ok ? ok({ given: given.value, own: own.value }) : own;
}

async function filesOf(
  bookIds: readonly number[],
  list: ListFiles,
): Promise<Result<HeldDataFile[], ContentServerError>> {
  const held: HeldDataFile[] = [];
  for (const bookId of bookIds) {
    // Sequential on purpose: one request at a time on the Content Server.
    const listed = await list(bookId);
    if (!listed.ok) return listed;
    held.push(...listed.value.map((file) => ({ ...file, bookId })));
  }
  return ok(held);
}

/** Whether two files hold the same bytes; files of two sizes do not, so only their sizes are looked at. */
async function sameContent(
  a: HeldDataFile,
  b: HeldDataFile,
  read: ReadFile,
): Promise<Result<boolean, ContentServerError>> {
  if (a.size !== b.size) return ok(false);
  const first = await read(a.bookId, a.name);
  if (!first.ok) return first;
  const second = await read(b.bookId, b.name);
  if (!second.ok) return second;
  const other = second.value;
  return ok(first.value.length === other.length && first.value.every((byte, i) => byte === other[i]));
}

/**
 * One key for all names that are one file on macOS and Windows: they differ in case (`Errata.txt`, `errata.txt`) or in
 * how an accent is stored. Both case steps are needed: one alone tells some Greek sigmas or a capital sharp s apart.
 */
const fileKey = (name: string): string => name.normalize("NFC").toLowerCase().toUpperCase();

/** The `nth` name to try for a file, its own first: then the folders Calibre's own merge gives a name that is taken (#489). */
const nameToTry = (name: string, nth: number): string => {
  if (nth === 0) return name;
  return `merge conflict${nth === 1 ? "" : ` ${nth - 1}`}/${name}`;
};

/** The files on the Target Book as the merge goes on, by {@link fileKey}: their name there, and where they are read from. */
type OnTarget = Map<string, { as: string; file: HeldDataFile }>;

/**
 * Where `file` goes. A name that is taken is never written: `/data-files/upload` overwrites it and keeps no copy in
 * Calibre's trash.
 */
async function placed(
  file: HeldDataFile,
  onTarget: OnTarget,
  read: ReadFile,
): Promise<Result<Pick<DataFileMove, "action" | "as">, ContentServerError>> {
  for (let nth = 0; ; nth += 1) {
    const name = nameToTry(file.name, nth);
    const taken = onTarget.get(fileKey(name));
    if (taken === undefined) return ok({ action: "moves", as: name });
    // one at a time: the first equal file ends the search
    const same = await sameContent(taken.file, file, read);
    if (!same.ok) return same;
    if (same.value) return ok({ action: "already_there", as: taken.as });
  }
}

/** Where each of the Source Books' files goes. */
export async function planDataFiles(
  { own, given }: MergeFiles,
  read: ReadFile,
): Promise<Result<DataFileMove[], ContentServerError>> {
  const onTarget: OnTarget = new Map(own.map((file) => [fileKey(file.name), { as: file.name, file }]));
  const moves: DataFileMove[] = [];
  for (const file of given) {
    const place = await placed(file, onTarget, read);
    if (!place.ok) return place;
    const { action, as } = place.value;
    moves.push({ name: file.name, sourceId: file.bookId, size: file.size, action, as });
    if (action === "moves") onTarget.set(fileKey(as), { as, file });
  }
  return ok(moves);
}

/** Whether a Book's Data files, as Calibre lists them, have the one a merge added. */
export const listsFile = (files: readonly DataFile[], { as, size }: Pick<DataFileMove, "as" | "size">): boolean =>
  files.some((file) => fileKey(file.name) === fileKey(as) && file.size === size);

/**
 * Each Book's version, its Data files included, for a Confirmation to bind: adding one does not move `last_modified`
 * (#489), and the human's yes covers only the files the Preview showed. A Book without any keeps its `last_modified`.
 */
export function versionsWithFiles<B extends { id: number; lastModified: string }>(
  signer: ConfirmationSigner,
  books: readonly B[],
  { own, given }: MergeFiles,
): B[] {
  return books.map((book) => {
    const files = [...own, ...given].flatMap(({ bookId, name, size }) =>
      bookId === book.id ? [`${size} ${name}`] : [],
    );
    if (files.length === 0) return book;
    // its own prefix, as the other digests', and one digest, so the token stays small for many files
    const digest = signer.sign(`data_files:${JSON.stringify(files.toSorted((a, b) => (a < b ? -1 : 1)))}`);
    return { ...book, lastModified: `${book.lastModified} ${digest}` };
  });
}
