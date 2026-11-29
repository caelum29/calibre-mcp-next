// A failure that happened inside a resolved Library (#138). A use-case stamps the Library ID on
// every failure after the LibraryResolver, so the `tool call` line and Recent errors name the Library;
// the Content Server and converter errors themselves never learn about Libraries.
import { err, type Result } from "../kernel/result.js";

/**
 * A failure `E` that happened inside the Library it names, by Library ID: every failure after the
 * Library is resolved, except a refused Cursor. A failure before (library info, a refused pattern)
 * has no Library to name, except a library info failure of a call bound to one (#193).
 */
export type InLibrary<E> = E & { libraryId: string };

/** `result`, with `libraryId` added to its failure; a success passes through unchanged. */
export function inLibrary<T, E extends object>(libraryId: string, result: Result<T, E>): Result<T, InLibrary<E>> {
  return result.ok ? result : err({ ...result.error, libraryId });
}
