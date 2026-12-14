// What calibre_add_books does with a Book Calibre just added (#33): read what it stored, set in one
// set-fields what the probe knows better, and say what happened. Pure: the use-case passes the read
// and the write in as functions.
import type { Book } from "../book/book.js";
import type { FileProbe } from "../book/file-probe.js";
import type { ContentServerError } from "../content-server/content-server-error.js";
import type { Result } from "../kernel/result.js";
import { metadataFixes, type AddedFile } from "./add-books.js";
import type { FieldChanges } from "./field-values.js";

/** The calls on the Library the fix makes. */
export interface AddedBookCalls {
  read: (bookId: number) => Promise<Result<Book | undefined, ContentServerError>>;
  write: (bookId: number, changes: FieldChanges) => Promise<Result<unknown, ContentServerError>>;
}

/** A Book Calibre added, before its metadata is checked. */
export interface NewBook {
  path: string;
  bookId: number;
  /** As Calibre's answer gives it. */
  title: string;
  probe: FileProbe;
}

/** The outcome of an added file, and the Book as Calibre stored it, undefined when it could not be read. */
export interface SettledBook {
  outcome: AddedFile;
  stored: Book | undefined;
}

/** What the metadata fix did: the Fields it set and the title after it, or the code it failed with. */
type Fix = Pick<AddedFile, "title" | "fixed" | "fixFailed">;

/** One set-fields with `fixes`, when there are any; `title` is the Book's title before it. */
async function fix(
  calls: AddedBookCalls,
  bookId: number,
  { fixes, title }: { fixes: FieldChanges; title: string },
): Promise<Fix> {
  if (Object.keys(fixes).length === 0) return { title, fixed: [] };
  const sent = await calls.write(bookId, fixes);
  // The Book is added either way; the model learns the fix did not land.
  if (!sent.ok) return { title, fixed: [], fixFailed: sent.error.code };
  return { title: typeof fixes["title"] === "string" ? fixes["title"] : title, fixed: Object.keys(fixes) };
}

/** The added outcome, after one set-fields when Calibre stored worse metadata than the probe. */
export async function settleAddedBook(
  calls: AddedBookCalls,
  { path, bookId, title, probe }: NewBook,
): Promise<SettledBook> {
  const read = await calls.read(bookId);
  const stored = read.ok ? read.value : undefined;
  const fixes = stored ? metadataFixes(stored, probe) : {};
  const fixed = await fix(calls, bookId, { fixes, title: stored?.title ?? title });
  return { outcome: { outcome: "added", path, bookId, ...fixed }, stored };
}
