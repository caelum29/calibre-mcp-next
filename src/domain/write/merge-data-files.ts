// Where each Data file of the Source Books goes in a Book merge (#495, ADR-0043): to the Target Book under its own
// name, under a new one when another file has that name, or nowhere when the Target Book has the same file, as after a
// merge that stopped. Pure: the use-case hands in the lists and compares two files' bytes.
import type { DataFile } from "../book/book-files.js";
import type { ContentServerError } from "../content-server/content-server-error.js";
import { ok, type Result } from "../kernel/result.js";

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
export interface HeldDataFile extends DataFile {
  bookId: number;
}

/** Whether two files of one size have the same bytes. */
type SameBytes = (a: HeldDataFile, b: HeldDataFile) => Promise<Result<boolean, ContentServerError>>;

/** One file of a name: on macOS and Windows `Errata.txt` and `errata.txt` are, and an accent stored in two ways is too. */
const fileKey = (name: string): string => name.normalize("NFC").toLowerCase();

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
  sameBytes: SameBytes,
): Promise<Result<Pick<DataFileMove, "action" | "as">, ContentServerError>> {
  for (let nth = 0; ; nth += 1) {
    const name = nameToTry(file.name, nth);
    const taken = onTarget.get(fileKey(name));
    if (taken === undefined) return ok({ action: "moves", as: name });
    if (taken.file.size !== file.size) continue;
    // one at a time: the first equal file ends the search
    const same = await sameBytes(taken.file, file);
    if (!same.ok) return same;
    if (same.value) return ok({ action: "already_there", as: taken.as });
  }
}

/** Where each of the Source Books' files, in merge order, goes on a Target Book that has the files `own`. */
export async function planDataFiles(
  own: readonly HeldDataFile[],
  given: readonly HeldDataFile[],
  sameBytes: SameBytes,
): Promise<Result<DataFileMove[], ContentServerError>> {
  const onTarget: OnTarget = new Map(own.map((file) => [fileKey(file.name), { as: file.name, file }]));
  const moves: DataFileMove[] = [];
  for (const file of given) {
    const place = await placed(file, onTarget, sameBytes);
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
