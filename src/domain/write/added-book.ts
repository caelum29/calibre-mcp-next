// What calibre_add_books does with a Book Calibre just added (#33): read what it stored, set in one
// set-fields what the probe knows better and the tags of its folders (#576), and say what happened. Pure: the use-case passes the read
// and the write in as functions.
import type { Book } from "../book/book.js";
import type { FileProbe } from "../book/file-probe.js";
import type { ContentServerError } from "../content-server/content-server-error.js";
import { ok, type Result } from "../kernel/result.js";
import { metadataFixes, type AddedFile } from "./add-books.js";
import type { FieldChanges } from "./field-values.js";
import { missingTags } from "./folder-tags.js";

/** The calls on the Library the fix makes. */
export interface AddedBookCalls {
  read: (bookId: number) => Promise<Result<Book | undefined, ContentServerError>>;
  write: (bookId: number, changes: FieldChanges) => Promise<Result<unknown, ContentServerError>>;
  /** The tag's Library spelling, undefined when no Book carries it (ADR-0039). */
  spellingOf: (tag: string) => Promise<Result<string | undefined, ContentServerError>>;
}

/** A Book Calibre added, before its metadata is checked. */
export interface NewBook {
  path: string;
  bookId: number;
  /** As Calibre's answer gives it. */
  title: string;
  probe: FileProbe;
  /** The tags of its parent folders, when the Folder import asked for them. */
  folderTags?: readonly string[] | undefined;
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

/**
 * The whole tag list to write, the Book's own tags first, each new one as the Library spells it: another
 * case would rename that tag on every Book. Undefined when the Book carries them all.
 */
async function tagList(
  calls: AddedBookCalls,
  stored: Book,
  wanted: readonly string[],
): Promise<Result<string[] | undefined, ContentServerError>> {
  const missing = missingTags(stored.tags, wanted);
  if (missing.length === 0) return ok(undefined);
  const spelled: string[] = [];
  for (const tag of missing) {
    const found = await calls.spellingOf(tag);
    if (!found.ok) return found;
    spelled.push(found.value ?? tag);
  }
  return ok([...stored.tags, ...spelled]);
}

/** The Fields to set, and the code the tags' spelling lookup failed with, when it did. */
interface Fixes {
  changes: FieldChanges;
  tagsFailed?: ContentServerError["code"];
}

/** Every Field to set on a Book as stored: the probe's fixes, and the folder tags when they can be spelled. */
async function fixesFor(
  calls: AddedBookCalls,
  stored: Book,
  { probe, folderTags: wanted = [] }: NewBook,
): Promise<Fixes> {
  const changes = metadataFixes(stored, probe);
  const tags = await tagList(calls, stored, wanted);
  // a failed lookup costs only the tags: the other fixes do not depend on it
  if (!tags.ok) return { changes, tagsFailed: tags.error.code };
  if (tags.value !== undefined) changes["tags"] = tags.value;
  return { changes };
}

/** The added outcome, after one set-fields when the Book lacks something this server knows. */
export async function settleAddedBook(calls: AddedBookCalls, book: NewBook): Promise<SettledBook> {
  const { path, bookId } = book;
  const read = await calls.read(bookId);
  const stored = read.ok ? read.value : undefined;
  const title = stored?.title ?? book.title;
  const added = (fixed: Fix): SettledBook => ({ outcome: { outcome: "added", path, bookId, ...fixed }, stored });
  // without the stored Book a tag write could drop its own tags, so asked tags that cannot be set are said
  if (!read.ok && book.folderTags?.length) return added({ title, fixed: [], fixFailed: read.error.code });
  if (!stored) return added({ title, fixed: [] });
  const { changes, tagsFailed } = await fixesFor(calls, stored, book);
  const fixed = await fix(calls, bookId, { fixes: changes, title });
  return added(tagsFailed === undefined ? fixed : { fixFailed: tagsFailed, ...fixed });
}
