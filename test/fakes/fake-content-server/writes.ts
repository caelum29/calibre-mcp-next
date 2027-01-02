// The Writes part of FakeContentServer: the ContentServerWrites port over the same Books the reads read,
// so a read after a write sees it (ADR-0025, ADR-0046), with the failures a test plans for the next write.
import type { ContentServerWrites, SetFieldsCall } from "../../../src/app/ports/content-server.js";
import type { Book } from "../../../src/domain/book/book.js";
import type { ContentServerError } from "../../../src/domain/content-server/content-server-error.js";
import { err, ok, type Result } from "../../../src/domain/kernel/result.js";
import type { CategoryItemChange } from "../../../src/domain/write/category-item-change.js";
import type { FieldChanges, StoredFields } from "../../../src/domain/write/field-values.js";
import { storedFieldsOf } from "../../../src/domain/write/book-update.js";
import type { NamedBook, UploadAnswer, UploadFile } from "../../../src/domain/write/upload.js";
import { aBook } from "../builders.js";
import { applyChanges } from "../apply-changes.js";
import { changeItem, respellItems } from "../category-items.js";
import { stampChanged } from "../last-modified.js";
import { MetadataLookupPart, type MetadataLookupOptions } from "./metadata-lookup.js";

/** What Calibre reads from an uploaded file: its answer's title and authors, plus stored identifiers. */
export interface UploadedMetadata extends NamedBook {
  identifiers?: Record<string, string>;
}

/** One write as the fake received it, for tests that check what reached the write port. */
export interface WriteCall {
  method: keyof ContentServerWrites;
  libraryId: string;
  bookId: number;
  changes: FieldChanges;
}

/** One `addBook` call as the fake received it. */
export interface UploadCall {
  libraryId: string;
  name: string;
  allowDuplicate: boolean;
}

/** A failure the next call of one write method returns, applied first or not. */
interface PlannedFailure {
  error: ContentServerError;
  /** The write reached Calibre and was applied before its answer was lost. */
  afterApplying: boolean;
}

/** The options of the Writes part. */
export interface WritesOptions extends MetadataLookupOptions {
  /**
   * Title and authors Calibre reads from an uploaded file, by file name, and the identifiers it
   * stores from the file's embedded metadata. A file not named here is read as Calibre reads one
   * without metadata: its name without the extension, by "Unknown".
   */
  uploads?: Record<string, UploadedMetadata>;
  /**
   * The Calibre whose `set-fields` answer the fake gives (#1021). From 9.22 it answers Comments and an
   * html comments column re-written, though it stores them as sent; absent, or 9.21: the stored value.
   */
  calibre?: "9.21" | "9.22";
}

/** HTML as Calibre 9.22's `remove_scripts` writes it back, as far as #1021 saw it. */
const rewritten = (html: string): string =>
  html
    .replaceAll(/<script\b[^]*?<\/script>/g, "")
    .replaceAll("&quot;", '"')
    .replaceAll("&nbsp;", "\u00a0");

/** The Fields of `book` as 9.22 answers them: `long-text` and `short-text` columns come back as stored. */
function answeredBy922(book: Book): StoredFields {
  const html = new Set(
    book.customFields
      .filter((field) => field.datatype === "comments" && (field.interpretAs ?? "html") === "html")
      .map((field) => field.key),
  );
  return Object.fromEntries(
    Object.entries(storedFieldsOf(book)).map(([field, value]) => [
      field,
      (field === "comments" || html.has(field)) && typeof value === "string" ? rewritten(value) : value,
    ]),
  );
}

/** A file name without its extension, as Calibre titles a file without metadata. */
const stem = (name: string): string => (name.includes(".") ? name.slice(0, name.lastIndexOf(".")) : name);

const lowerNames = (names: readonly string[]): string => names.map((n) => n.toLowerCase()).join("&");

function sameNamedBook(book: NamedBook, other: NamedBook): boolean {
  return (
    book.title.toLowerCase() === other.title.toLowerCase() && lowerNames(book.authors) === lowerNames(other.authors)
  );
}

/** `setFields`, `addBook`, `deleteBooks` and `changeCategoryItem`. */
export class WritesPart extends MetadataLookupPart {
  readonly #uploadMetadata: Map<string, UploadedMetadata>;
  readonly #answered: (book: Book) => StoredFields;
  readonly #nextFailures = new Map<keyof ContentServerWrites, PlannedFailure>();
  #nextItemCount: number | undefined;
  /** Every write, in order. */
  readonly writes: WriteCall[] = [];
  /** Every `addBook` call, in order. */
  readonly uploads: UploadCall[] = [];
  /** Every `deleteBooks` call, in order. */
  readonly deletions: { libraryId: string; bookIds: number[] }[] = [];
  /** Every `changeCategoryItem` call, in order. */
  readonly itemChanges: ({ libraryId: string } & CategoryItemChange)[] = [];

  constructor(options: WritesOptions = {}) {
    super(options);
    this.#uploadMetadata = new Map(Object.entries(options.uploads ?? {}));
    this.#answered = options.calibre === "9.22" ? answeredBy922 : storedFieldsOf;
  }

  /**
   * Make the next call of one write method fail with `error`. `afterApplying: true` applies the
   * write first, as when Calibre applied it and the connection dropped before its answer came.
   */
  failNext(
    method: keyof ContentServerWrites,
    error: ContentServerError,
    options: { afterApplying?: boolean } = {},
  ): void {
    this.#nextFailures.set(method, { error, afterApplying: options.afterApplying ?? false });
  }

  /** Make the next `changeCategoryItem` report this count, as when a Book gained the item in between. */
  answerNextItemChange(changed: number): void {
    this.#nextItemCount = changed;
  }

  setFields({ libraryId, bookId, changes, cover }: SetFieldsCall) {
    this.writes.push({ method: "setFields", libraryId, bookId, changes: structuredClone(changes) });
    const planned = this.#nextFailures.get("setFields");
    this.#nextFailures.delete("setFields");
    if (this.failure) return Promise.resolve(err(this.failure));
    if (planned && !planned.afterApplying) return Promise.resolve(err(planned.error));
    const books = this.books.get(libraryId);
    const book = books?.find(({ id }) => id === bookId);
    if (!this.serves(libraryId) || !books || !book) return Promise.resolve(this.notFound());
    const applied = applyChanges(book, changes);
    // Calibre answers 500 to a Field name it does not have: a KeyError inside set-fields.
    if (!applied) {
      return Promise.resolve(
        err<ContentServerError>({ code: "write_unconfirmed", retryable: false, url: this.url, status: 500 }),
      );
    }
    const written = books.map((other) => (other === book ? applied : other));
    this.#store(libraryId, respellItems(written, applied, Object.keys(changes)));
    // a cover is a Field of set-fields too (#489): it moves lastModified though no other Field changed
    if (cover) {
      this.storeCover(libraryId, bookId, cover);
      this.touch(libraryId, bookId);
    }
    if (planned) return Promise.resolve(err(planned.error));
    return Promise.resolve(ok(this.#answered(structuredClone(applied))));
  }

  addBook(libraryId: string, file: UploadFile, allowDuplicate: boolean) {
    this.uploads.push({ libraryId, name: file.name, allowDuplicate });
    const planned = this.#nextFailures.get("addBook");
    this.#nextFailures.delete("addBook");
    if (this.failure) return Promise.resolve(err(this.failure));
    if (planned && !planned.afterApplying) return Promise.resolve(err(planned.error));
    const books = this.books.get(libraryId) ?? [];
    if (!this.serves(libraryId)) return Promise.resolve(this.notFound());
    const named = this.#uploadMetadata.get(file.name) ?? { title: stem(file.name), authors: ["Unknown"] };
    const read = { title: named.title, authors: [...named.authors] };
    // Calibre's own check with duplicates off: the same title and authors, ignoring case.
    const duplicates = allowDuplicate ? [] : books.filter((book) => sameNamedBook(book, read));
    const answer: UploadAnswer =
      duplicates.length > 0
        ? { ...read, added: false, duplicates: duplicates.map((b) => ({ title: b.title, authors: [...b.authors] })) }
        : {
            ...read,
            added: true,
            bookId: this.#addBook(libraryId, books, { ...read, name: file.name, identifiers: named.identifiers ?? {} }),
          };
    if (planned) return Promise.resolve(err(planned.error));
    return Promise.resolve(ok(answer));
  }

  deleteBooks(libraryId: string, ids: readonly number[]): Promise<Result<void, ContentServerError>> {
    this.deletions.push({ libraryId, bookIds: [...ids] });
    const planned = this.#nextFailures.get("deleteBooks");
    this.#nextFailures.delete("deleteBooks");
    if (this.failure) return Promise.resolve(err(this.failure));
    if (planned && !planned.afterApplying) return Promise.resolve(err(planned.error));
    if (!this.serves(libraryId)) return Promise.resolve(this.notFound());
    // Calibre moves the Books it has to its trash and says nothing of the ids it lacks (#31 live probe).
    const gone = new Set(ids);
    this.books.set(
      libraryId,
      (this.books.get(libraryId) ?? []).filter((book) => !gone.has(book.id)),
    );
    return Promise.resolve(planned ? err(planned.error) : ok(undefined));
  }

  changeCategoryItem(libraryId: string, change: CategoryItemChange): Promise<Result<number, ContentServerError>> {
    this.itemChanges.push({ libraryId, ...change });
    const planned = this.#nextFailures.get("changeCategoryItem");
    this.#nextFailures.delete("changeCategoryItem");
    if (this.failure) return Promise.resolve(err(this.failure));
    if (planned && !planned.afterApplying) return Promise.resolve(err(planned.error));
    if (!this.serves(libraryId)) return Promise.resolve(this.notFound());
    const limit = change.query === undefined ? undefined : this.matched(libraryId, change.query);
    const applied = changeItem(this.books.get(libraryId) ?? [], change, limit);
    if (!applied) {
      // Calibre's `[false, message]`, in the Content Server's language.
      const reason = `No item named ${change.item} found in the field ${change.field}`;
      return Promise.resolve(err({ code: "server_error", retryable: false, url: this.url, status: 200, reason }));
    }
    this.#store(libraryId, applied.books);
    const count = this.#nextItemCount ?? applied.changed;
    this.#nextItemCount = undefined;
    return Promise.resolve(planned ? err(planned.error) : ok(count));
  }

  /**
   * Take the failure planned for the next call of `method`: `now` to return before applying, `after` to
   * return once applied, as when the connection dropped after Calibre applied the write.
   */
  protected takePlanned(method: keyof ContentServerWrites): { now?: ContentServerError; after?: ContentServerError } {
    const planned = this.#nextFailures.get(method);
    this.#nextFailures.delete(method);
    if (this.failure) return { now: this.failure };
    if (!planned) return {};
    return planned.afterApplying ? { after: planned.error } : { now: planned.error };
  }

  /** Mark one Book last modified now, as a write Calibre applies to it does (#290). */
  protected touch(libraryId: string, bookId: number): void {
    const books = this.books.get(libraryId) ?? [];
    const now = new Date(this.clock()).toISOString().replace("Z", "+00:00");
    this.books.set(
      libraryId,
      books.map((book) => (book.id === bookId ? { ...book, lastModified: now } : book)),
    );
  }

  /** Store the Books a write left, each one it changed last modified now (#290). */
  #store(libraryId: string, books: readonly Book[]): void {
    this.books.set(libraryId, stampChanged(this.books.get(libraryId) ?? [], books, this.clock()));
  }

  /** Store a new Book with the next id, as Calibre's add does; its one Format is the file's. */
  #addBook(libraryId: string, books: Book[], file: Required<UploadedMetadata> & { name: string }): number {
    const id = Math.max(0, ...this.#allBookIds()) + 1;
    const format = file.name.includes(".") ? (file.name.split(".").pop() ?? "").toUpperCase() : "";
    const { title, authors, identifiers } = file;
    books.push(aBook({ id, title, authors, identifiers, formats: format ? [format] : [] }));
    this.books.set(libraryId, books);
    return id;
  }

  #allBookIds(): number[] {
    return [...this.books.values()].flatMap((books) => books.map((book) => book.id));
  }
}
