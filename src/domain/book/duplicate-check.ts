// The duplicate check before an upload (#33, #204, #341): which Library searches find the
// candidates for a file, and which candidates it duplicates, by ISBN or by the same-work matcher
// that find_duplicates uses. Pure: the searches run through the read port.
import type { Book } from "./book.js";
import type { FileProbe } from "./file-probe.js";
import type { CandidateBook } from "./normalize.js";

/** The Books a file duplicates, and why. */
export interface DuplicateMatch {
  /** Book ids, ascending. */
  of: number[];
  reason: "isbn" | "title";
}

/** The Calibre search expressions whose hits are the file's candidates. */
export function duplicateQueries(probe: FileProbe): string[] {
  throw new Error(`not implemented: duplicateQueries(${probe.title})`);
}

/** What the matcher reads of a Library Book. */
export function candidateOf(book: Book): CandidateBook {
  throw new Error(`not implemented: candidateOf(${book.id})`);
}

/** The candidates the file duplicates; undefined when none. */
export function findDuplicates(probe: FileProbe, candidates: readonly CandidateBook[]): DuplicateMatch | undefined {
  throw new Error(`not implemented: findDuplicates(${probe.title}, ${candidates.length})`);
}
