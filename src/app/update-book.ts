// Use-case: set the Fields of one Book (calibre_update_book). Reads the Book first (its Library is
// resolved for a write, ADR-0026), puts each Category value in the Library's spelling (ADR-0039), sends
// one set-fields write (ADR-0025), and after a write with no answer checks one read of the Book before
// it reports an Unconfirmed write (ADR-0027). Comments are sanitised first, and what the sanitiser
// removed, and what markup the old Comments lost, is reported (ADR-0049), for a custom column of
// datatype comments too (#517). Domain + ports only.
import type { Book, CustomField } from "../domain/book/book.js";
import type { BookNotFound } from "../domain/book/book-details.js";
import type { ContentServerError } from "../domain/content-server/content-server-error.js";
import type { LibrarySpelling } from "../domain/library/category-item.js";
import { inLibrary, type InLibrary } from "../domain/library/in-library.js";
import type { LibraryNotFound } from "../domain/library/library-choice.js";
import { err, ok, type Result } from "../domain/kernel/result.js";
import {
  changesFor,
  changesHeld,
  dateColumnsOf,
  fieldDiff,
  ratingColumnsOf,
  storedFieldsOf,
  type BookUpdate,
  type FieldEdits,
  type InvalidInput,
} from "../domain/write/book-update.js";
import { longEnumerationsOf } from "../domain/write/update-fence.js";
import { normaliseFieldEdits, type FieldRefusal, type NormalisedFieldEdits } from "../domain/write/field-edit-rules.js";
import type { StoredFields } from "../domain/write/field-values.js";
import {
  commentsColumnReports,
  commentsColumnsToWrite,
  htmlAsStored,
  lostByChange,
} from "../domain/write/comments-columns.js";
import {
  differingSpellings,
  editsInLibrarySpelling,
  editValuesToSpell,
  selectionSpelling,
} from "../domain/write/library-spelling.js";
import type { CategoryItems } from "./ports/category-items.js";
import type { ContentServer, ContentServerWrites, SetFieldsCall } from "./ports/content-server.js";
import type { BookResolver } from "./ports/library-resolver.js";

type UpdateBookServer = Pick<ContentServer, "book">;

/** The ports updateBook reads and writes through. */
export interface UpdateBookPorts {
  server: UpdateBookServer;
  writes: Pick<ContentServerWrites, "setFields">;
  libraries: BookResolver;
  /** The Library spelling of a Category item the Book does not carry (ADR-0039). */
  items: CategoryItems;
}

/** One call: the Book, its Library, and the Fields to set. */
export interface UpdateBookRequest {
  /** Numeric book id, or a uuid, bare or as `uuid:…`. */
  id: number | string;
  /** Library ID or display name; omitted = the only Library, refused while more are served (ADR-0026). */
  library?: string | undefined;
  fields: FieldEdits;
}

/** Every way an update can fail; after the Library is resolved, a failure names it (#138). */
export type UpdateBookError =
  | ContentServerError
  | LibraryNotFound
  | FieldRefusal
  | InvalidInput
  | InLibrary<ContentServerError | BookNotFound | InvalidInput | FieldRefusal>;

/** Set the Fields `request` names on one Book, sending one write, and report what changed. */
export async function updateBook(
  ports: UpdateBookPorts,
  request: UpdateBookRequest,
): Promise<Result<BookUpdate, UpdateBookError>> {
  // Before anything is read: a value Calibre would refuse or change never reaches it (#278).
  const fields = normaliseFieldEdits(request.fields);
  if (!fields.ok) return fields;
  // A write may not fall back on the Default Library while more than one is served (ADR-0026).
  const library = await ports.libraries.resolve({ requested: request.library, purpose: "write" });
  if (!library.ok) return library;
  const id = await ports.libraries.bookId(library.value, request.id);
  if (!id.ok) return inLibrary(library.value, id);
  return inLibrary(library.value, await updateIn(ports, library.value, { id: id.value, fields: fields.value }));
}

/** The update in the Library already chosen: read, spell, write once, and the diff. */
async function updateIn(
  ports: UpdateBookPorts,
  libraryId: string,
  { id, fields: given }: { id: number; fields: NormalisedFieldEdits },
): Promise<Result<BookUpdate, ContentServerError | BookNotFound | InvalidInput | FieldRefusal>> {
  const before = await ports.server.book(libraryId, id);
  if (!before.ok) return before;
  if (!before.value) return err({ code: "book_not_found", id: String(id), libraryId });
  // How a comments column is written depends on its column, known only now the Book is read.
  const columns = commentsColumnsToWrite(before.value.customFields, given);
  if (!columns.ok) return columns;
  const fields = columns.value.edits;
  const spellings = await librarySpellings(ports, { libraryId, book: before.value, fields });
  if (!spellings.ok) return spellings;
  const changes = changesFor(before.value, editsInLibrarySpelling(fields, spellings.value));
  if (!changes.ok) return changes;
  const ratingColumns = ratingColumnsOf(before.value.customFields);
  const call = { libraryId, bookId: id, changes: changes.value, ratingColumns };
  const after = await fieldsAfterWrite(ports, call, before.value.customFields);
  if (!after.ok) return after;
  const title = after.value.fields["title"];
  const differing = differingSpellings(spellings.value);
  const removed = fields.commentsRemoved ?? [];
  const changed = fieldDiff(
    { before: storedFieldsOf(before.value), after: after.value.fields },
    changes.value,
    dateColumnsOf(before.value.customFields),
  );
  const lost = lostByChange("comments", changed);
  const reports = commentsColumnReports(before.value.customFields, columns.value.removed, changed);
  const enumerations = longEnumerationsOf(before.value.customFields, changed);
  return ok({
    libraryId,
    bookId: id,
    title: typeof title === "string" ? title : before.value.title,
    changed,
    ...(removed.length > 0 && { commentsRemoved: removed }),
    ...(lost.length > 0 && { lostMarkup: lost }),
    ...(reports.length > 0 && { commentsColumns: reports }),
    confirmedByReRead: after.value.confirmedByReRead,
    ...(differing.length > 0 && { librarySpellings: differing }),
    ...(enumerations.length > 0 && { longEnumerations: enumerations }),
  });
}

/** One Book as read, and the Fields a call sets on it. */
interface BookEdits {
  libraryId: string;
  book: Book;
  fields: FieldEdits;
}

/**
 * Each Category value in the spelling the Library already uses: the Book's own first, else from one
 * CategoryItems lookup; a value the Library lacks keeps the caller's spelling. Calibre keeps one item
 * per name in any case, so another spelling would rename it on every Book (ADR-0039).
 */
async function librarySpellings(
  { items }: Pick<UpdateBookPorts, "items">,
  { libraryId, book, fields }: BookEdits,
): Promise<Result<LibrarySpelling[], ContentServerError | InvalidInput>> {
  // A custom column the Book lacks is refused before any value costs a search.
  const values = editValuesToSpell(book.customFields, fields);
  if (!values.ok) return values;
  const spellings: LibrarySpelling[] = [];
  // One value at a time: a call names a few values, and the first failed lookup ends the call.
  for (const value of values.value) {
    const own = selectionSpelling([book], value);
    const found = own === undefined ? await items.lookup(libraryId, value) : undefined;
    if (found?.ok === false) return found;
    spellings.push({ field: value.field, asked: value.name, written: own ?? found?.value.spelling ?? value.name });
  }
  return ok(spellings);
}

/**
 * The Book's Fields after the write: its answer, with the HTML long texts as stored (`columns` says which
 * those are), or one read when no answer came. The write is sent once; the read is not a retry (ADR-0027).
 */
async function fieldsAfterWrite(
  ports: UpdateBookPorts,
  call: SetFieldsCall,
  columns: readonly CustomField[],
): Promise<Result<{ fields: StoredFields; confirmedByReRead: boolean }, ContentServerError>> {
  const { libraryId, bookId, changes } = call;
  const sent = await ports.writes.setFields(call);
  if (sent.ok) return ok({ fields: { ...sent.value, ...htmlAsStored(columns, changes) }, confirmedByReRead: false });
  if (sent.error.code !== "write_unconfirmed") return sent;
  const reread = await ports.server.book(libraryId, bookId);
  // A failed read leaves it an Unconfirmed write, with the text ADR-0025 gives it.
  if (!reread.ok || !reread.value) return sent;
  const fields = storedFieldsOf(reread.value);
  return changesHeld(fields, changes, dateColumnsOf(reread.value.customFields))
    ? ok({ fields, confirmedByReRead: true })
    : sent;
}

/** updateBook bound to its ports: what the tool injects (ADR-0021). */
export type UpdateBook = (request: UpdateBookRequest) => Promise<Result<BookUpdate, UpdateBookError>>;

/** Binds updateBook to its ports; the Write module calls it through provideOverPorts. */
export const createUpdateBook =
  (ports: UpdateBookPorts): UpdateBook =>
  (request) =>
    updateBook(ports, request);

/** DI token for {@link UpdateBook}. */
export const UPDATE_BOOK = Symbol("UpdateBook");
