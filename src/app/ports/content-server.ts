// Ports of the Content Server adapter (src/adapters/content-server/), bound in CalibreCoreModule.
// Every Calibre call, writes included, goes over its HTTP (ADR-0002), so WRITE_PORTS lives here too.
import type { AnnotationSearch, StoredAnnotation } from "../../domain/annotations/annotation.js";
import type { Book, BookCover, BookSummaryRecord } from "../../domain/book/book.js";
import type { CoverSize, DataFile, FormatSize } from "../../domain/book/book-files.js";
import type { ByteRange, FormatFile, FormatRange, RangePastEnd } from "../../domain/book/format-range.js";
import type { PageRequest, SearchPage } from "../../domain/book/search.js";
import type { ConversionAborted } from "../../domain/book-text/extraction-error.js";
import type { ContentServerError } from "../../domain/content-server/content-server-error.js";
import type { FtsMatches, InvalidWithin } from "../../domain/full-text/full-text-matches.js";
import type { Result } from "../../domain/kernel/result.js";
import type { WriteAccess } from "../../domain/content-server/write-access.js";
import type { Category, CategoryItemsPage, CategoryPageRequest } from "../../domain/library/category.js";
import type { CustomColumn } from "../../domain/library/custom-column.js";
import type { LookupQuery, MetadataLookup } from "../../domain/curation/metadata-lookup.js";
import type { LibraryInfo } from "../../domain/library/library.js";
import type { CountedDefinition, NamedDefinition, NamedSearches } from "../../domain/library/named-searches.js";
import type { ItemNote, Note, NoteRef } from "../../domain/notes/note.js";
import type { CategoryItemChange } from "../../domain/write/category-item-change.js";
import type { FieldChanges, StoredFields } from "../../domain/write/field-values.js";
import type { UploadAnswer, UploadFile } from "../../domain/write/upload.js";

/** What the Content Server adapter needs to know: where to call, how to log in, how patient to be. */
export interface ContentServerSettings {
  /** Base URL of the Content Server, `http://` or `https://`. */
  serverUrl: string;
  /** Login; both set means digest or basic auth, either unset means anonymous (ADR-0007). */
  username?: string;
  password?: string;
  /** Per-request timeout; in a Format download, the longest gap without a byte ({@link DownloadLimits}). */
  requestTimeoutMs: number;
  /** Extra attempts for an idempotent GET after a timeout, connection error or 5xx. */
  maxRetries: number;
  /** Base of the exponential backoff between attempts; jitter is added. */
  retryBaseDelayMs: number;
  /** Budget for one read including retries; a Format download takes its caller's instead ({@link DownloadLimits}). */
  totalDeadlineMs: number;
}

/**
 * How long a Format download may take and what cancels it (ADR-0063). Besides its total, an attempt ends
 * after `requestTimeoutMs` without a byte, however long the whole file takes.
 */
export interface DownloadLimits {
  /** When the whole download ends, retries included, in milliseconds since the Unix epoch; undefined = no end. */
  endsAt: number | undefined;
  /** The tool call's signal: a cancelled call stops its download as `conversion_aborted`. */
  signal?: AbortSignal | undefined;
}

/**
 * The Calibre Content Server, as far as the Read slice needs it. Expected failures come back as
 * {@link ContentServerError} values (ADR-0016), never as throws.
 */
export interface ContentServer {
  /** The Libraries it serves, its version and the login scheme that worked. */
  libraryInfo(): Promise<Result<LibraryInfo, ContentServerError>>;
  /** Whether Calibre full-text search is enabled for a Library. */
  ftsEnabled(libraryId: string): Promise<Result<boolean, ContentServerError>>;
  /** How many Books a Library holds. */
  bookCount(libraryId: string): Promise<Result<number, ContentServerError>>;
  /**
   * A Library's Custom columns, from the field metadata of `/interface-data/init` (#399), in the
   * order Calibre gives them; an empty list when it has none.
   */
  customColumns(libraryId: string): Promise<Result<CustomColumn[], ContentServerError>>;
  /**
   * The words a Library's search expressions read as Fields: the `search_terms` of its field metadata,
   * custom columns and user categories included (`/interface-data/init`, #464). Grouped search terms
   * are not among them: Calibre does not expose them.
   */
  searchTerms(libraryId: string): Promise<Result<string[], ContentServerError>>;
  /**
   * The names of a Library's Saved searches (the items of `/ajax/category` of its `search` Category, A
   * to Z) and Virtual libraries (`/interface-data/init`, in the order it gives them), read without write
   * access on any Calibre version (#498). A read that fails makes its own kind `unknown`, never the call.
   * Asked beside {@link customColumns}, it shares that call's `/interface-data/init` request.
   */
  namedSearches(libraryId: string): Promise<NamedSearches>;
  /**
   * A Library's Saved searches with their expressions (`POST /cdb/cmd/saved_searches/0`, `list`, Calibre
   * 9.18 and newer; an older one is `calibre_too_old`). A read sent as POST, on this port (ADR-0025). As
   * #497 recorded on Calibre 9.21: the command is not `readonly`, so a login without write access gets
   * 403 `write_access_denied` even to list. Of two names that differ only in case, Calibre gives the
   * first one's expression for both.
   */
  savedSearches(libraryId: string): Promise<Result<NamedDefinition[], ContentServerError>>;
  /**
   * A Library's Virtual libraries with their expressions, from `/interface-data/init`, in the order it
   * gives them. As #497 recorded on Calibre 9.21, it needs no write access.
   */
  virtualLibraries(libraryId: string): Promise<Result<NamedDefinition[], ContentServerError>>;
  /**
   * A Library's Virtual libraries with their expressions and Calibre's Book count of each (`POST
   * /cdb/cmd/virtual_libraries/0`, `list`, Calibre 9.18 and newer; an older one is `calibre_too_old`). A
   * read sent as POST, on this port (ADR-0025). As #497 recorded on Calibre 9.21: the command is not
   * `readonly`, so a login without write access gets 403 `write_access_denied` even to list, and the
   * count of an expression Calibre cannot run is null.
   */
  virtualLibraryCounts(libraryId: string): Promise<Result<CountedDefinition[], ContentServerError>>;
  /**
   * The Books a Calibre search expression matches, one page of their ids, plus the total. The
   * expression goes to Calibre unchanged; an empty one matches every Book. The page's Sort orders
   * them as Calibre does (#392), ties by title unless it names title: `title` (the default) is
   * Calibre's default order; `newest` is by the date each Book was added (Calibre's `timestamp`),
   * newest first, where, as #177 recorded on Calibre 9.20, Books added in the same second keep
   * ascending id order (14 before 15). As recorded on 9.20, a Book with no value for a Field sorts
   * as Calibre stores it: an undated one as year 101, an unrated one or unset number as 0, no series
   * before any. A Sort naming a Field Calibre cannot sort by (its 404) is `invalid_query` with `sort`.
   */
  search(libraryId: string, query: string, page: PageRequest): Promise<Result<SearchPage, ContentServerError>>;
  /**
   * Title, authors, last_modified, the date added, tags, identifiers and the other Fields a bulk update sets of
   * the Books with these ids, in the order given; an id no Book has is left out.
   */
  bookSummaries(libraryId: string, ids: readonly number[]): Promise<Result<BookSummaryRecord[], ContentServerError>>;
  /** Every Field and Format of one Book; undefined when the Library has no Book with that id. */
  book(libraryId: string, id: number): Promise<Result<Book | undefined, ContentServerError>>;
  /**
   * A thumbnail of a Book's cover, small enough for a Widget to show many (#24), or a larger one the
   * model can read small print on (`size`, #474; `thumbnail` when omitted); undefined when the Book has none. Sent with the login, so a remote Library's covers reach a Widget through this server.
   */
  coverThumbnail(
    libraryId: string,
    id: number,
    size?: CoverSize,
  ): Promise<Result<BookCover | undefined, ContentServerError>>;
  /**
   * A Book's cover as Calibre stores it, whole, for a Book merge to copy (`GET /get/cover`, #493). A Book
   * without a cover gets an image Calibre generates (#177), so a caller asks only for one that has a cover.
   */
  cover(libraryId: string, id: number): Promise<Result<BookCover, ContentServerError>>;
  /**
   * The Data files of one Book, by name inside its data folder, in Calibre's order; an empty list when
   * it has none (`GET /interface-data/book-metadata`, Calibre 7.23 and newer). As #177 recorded on
   * Calibre 9.20, it needs no write access.
   */
  dataFiles(libraryId: string, id: number): Promise<Result<DataFile[], ContentServerError>>;
  /**
   * The bytes of one Data file of a Book, by its name inside the Book's data folder (`errata.txt`,
   * `merge conflict/errata.txt`), through `GET /data-files/get` (Calibre 7.23 and newer; a Calibre
   * without the route is `calibre_too_old`). As #489 recorded on Calibre 9.20, it needs no write access;
   * a name the Book does not have is a 404 `bad_response`.
   */
  dataFile(libraryId: string, id: number, name: string): Promise<Result<Uint8Array, ContentServerError>>;
  /**
   * The bytes of one Format file of a Book (`format` in any case), within `limits`; a Format whose file is gone,
   * or one the Book does not have, is `format_file_missing` (Calibre answers both the same). A download still receiving bytes when its total ran out is a `timeout` with `stillReceiving`.
   */
  formatFile(
    file: FormatFile,
    limits: DownloadLimits,
  ): Promise<Result<Uint8Array, ContentServerError | ConversionAborted>>;
  /**
   * One byte range of a Format file, its total size and its version, through one
   * HTTP Range request to `/get/<FORMAT>/<id>` (ADR-0051). As #712 recorded on Calibre 9.20: a 206 with
   * `Content-Range` and an `ETag`, behind a login too; a range past the end of the file is cut there; one
   * that starts at or past the end is a 416, here {@link RangePastEnd}. A 200 (the Range ignored, the
   * whole file sent) is a `bad_response`, never passed on; a file gone or a missing Format is `format_file_missing`.
   */
  formatRange(file: FormatFile, range: ByteRange): Promise<Result<FormatRange, ContentServerError | RangePastEnd>>;
  /**
   * Calibre full-text search: the Books whose text matches an FTS5 query, best first, each once.
   * Fails with `fts_disabled` when the Library has full-text search off, `invalid_query` when
   * Calibre cannot parse the query. `within` is a Search expression Calibre applies before it ranks
   * (its `restriction`, #467): only the Books it selects are searched, none when it selects none. A
   * `template:` in it is refused as `invalid_query` before anything is sent; one Calibre cannot parse
   * is `invalid_input`.
   */
  ftsSearch(
    libraryId: string,
    query: string,
    within?: string,
  ): Promise<Result<FtsMatches, ContentServerError | InvalidWithin>>;
  /**
   * Snippets of one Book's text around the matches of the same query, each match between the
   * CALIBRE_HIGHLIGHT markers; an empty list when the Book has none.
   */
  ftsSnippets(libraryId: string, bookId: number, query: string): Promise<Result<string[], ContentServerError>>;
  /**
   * Write access: whether Calibre accepts writes from this login, asked of one Library by a probe
   * that changes nothing (`POST /cdb/cmd/set_metadata/999`, #223). A read sent as POST, so it is on
   * this port, never a write port (ADR-0025). Every failure is part of the answer, as `unknown`.
   */
  writeAccess(libraryId: string): Promise<WriteAccess>;
  /**
   * The Annotations Calibre's `annotations` command finds (`POST /cdb/cmd/annotations/1`, Calibre 9.18
   * and newer; an older one is `calibre_too_old`). A read sent as POST, on this port (ADR-0025).
   * Without a query, `get`: every Annotation of the Books found, newest first. With one, `search`:
   * Calibre's full-text search over highlighted text, notes and bookmark titles, best first. A
   * removed Annotation comes back as a skeleton (`removed: true`), which the domain drops. As #177
   * recorded on Calibre 9.20: the command is not `readonly`, so a login without write access gets
   * 403 `write_access_denied` even to read; a query Calibre cannot
   * parse is `invalid_query` with its reason. An Annotation belongs to one Format, and a highlight
   * may hold empty text.
   */
  annotations(libraryId: string, search: AnnotationSearch): Promise<Result<StoredAnnotation[], ContentServerError>>;
  /**
   * The Notes whose text matches a query, best first, each an excerpt (`POST /cdb/cmd/notes/0`, `search`,
   * Calibre 9.18 and newer; an older one is `calibre_too_old`). A read sent as POST, on this port
   * (ADR-0025). As #177 recorded on Calibre 9.20: the module is not `readonly`, so a login without
   * write access gets 403 `write_access_denied` even to search; a query Calibre cannot parse is
   * `invalid_query` with its reason. Calibre's excerpt is up to 32 words of the Note's plain text.
   */
  notes(libraryId: string, query: string): Promise<Result<Note[], ContentServerError>>;
  /**
   * One Category item's whole Note as Markdown (`GET /get-note-from-item-val`, Calibre 7.0 and newer,
   * no write access needed). An item without a Note, an item the Category does not have and a Category
   * that takes no Notes are answers, not failures.
   */
  note(libraryId: string, ref: NoteRef): Promise<Result<ItemNote, ContentServerError>>;
  /**
   * The Categories Calibre lists for a Library (`/ajax/categories`), by display name, A to Z, without
   * its own `All books` and `Newest`. As #177 recorded on Calibre 9.20: it carries no counts, leaves out
   * `formats` and `identifiers`, and, from Calibre's source, a Category with no items.
   */
  categories(libraryId: string): Promise<Result<Category[], ContentServerError>>;
  /**
   * One page of a Category's items with their Book counts (`/ajax/category`), the Category by its lookup
   * name; `limit` 0 gives only the number of items. Calibre sorts them: `name` by the item's sort value
   * (authors by author sort), `count` most Books first, `rating` best average rating first. For a
   * Category it shows as a hierarchy it lists only the top-level items. A Category it does not have is a
   * 404 `bad_response`.
   */
  categoryItems(
    libraryId: string,
    category: string,
    page: CategoryPageRequest,
  ): Promise<Result<CategoryItemsPage, ContentServerError>>;
  /**
   * Calibre's metadata sources asked about one Book (`/metadata-download`, Calibre 9.19 and newer; an
   * older one is `calibre_too_old`), waited for and read once: Calibre forgets a lookup once read. It
   * runs the sources the Library's owner configured and writes nothing, yet, as #457 recorded on
   * Calibre 9.20, it needs write access (403 `write_access_denied` without) and a Book the Library
   * has (404 `bad_response` for one it lacks). A lookup takes tens of seconds; one still running after
   * 50 s is aborted and fails as `timeout`. Calibre runs three lookups per login at once and answers a
   * fourth 429, a retryable `server_error`.
   */
  lookupMetadata(
    libraryId: string,
    bookId: number,
    query: LookupQuery,
  ): Promise<Result<MetadataLookup, ContentServerError>>;
}

/** DI token for {@link ContentServer}. */
export const CONTENT_SERVER = Symbol("ContentServer");

/**
 * The Content Server's writes (ADR-0025), over the same transport and login as {@link ContentServer}.
 * Each is sent once, never retried: a write sent with no answer, or answered 5xx, fails as
 * `write_unconfirmed`, since it may already be a Committed write. Bound only with the Write gate on.
 */
export interface ContentServerWrites {
  /**
   * Set Fields of one Book (`/cdb/set-fields`). Each Field named in `changes` gets its whole new
   * value, nothing is merged (an `identifiers` change is the full map). Values are in the units of
   * {@link ContentServer.book} (rating in stars, a custom rating column's too). The answer is the
   * Book's Fields as stored, except Comments and html comments columns: from Calibre 9.22 it gives them
   * re-written (`&quot;` as `"`, `&nbsp;` as U+00A0, scripts gone), not as stored (#1021).
   * A `cover` replaces the Book's cover, as #489 recorded on Calibre 9.20: its old cover is not kept in
   * Calibre's trash, so a caller that must keep one sets it only on a Book without one. Calibre takes a
   * JPEG or a PNG and answers anything else 400, a `bad_response`.
   */
  setFields(call: SetFieldsCall): Promise<Result<StoredFields, ContentServerError>>;
  /**
   * Add one Format file to a Book (`/cdb/set-fields` with `added_formats`, the file base64 inside the
   * JSON). The answer is every Format of the Book with the size Calibre stored, which can differ from the
   * file's (the 5553-byte probe EPUB was stored as 5583 bytes). As #489 recorded on Calibre 9.20: a
   * Format the Book already has is replaced, its old file not kept in Calibre's trash, so a caller that
   * must keep it sends only Formats the Book lacks. Calibre's body limit counts the base64 body, 4/3 of
   * the file: over it is `upload_too_large`, or `write_unconfirmed` when Calibre drops the connection.
   */
  addFormat(call: AddFormatCall): Promise<Result<FormatSize[], ContentServerError>>;
  /**
   * Add one Data file to a Book (`/data-files/upload`, the file base64 inside the JSON; a Calibre
   * without the route is `calibre_too_old`). The answer is the Book's Data files after it. As #489
   * recorded on Calibre 9.20: a name the Book already has is overwritten, the old file not kept in
   * Calibre's trash, so a caller that must keep it picks a free name; a name with a folder
   * (`merge conflict/errata.txt`) goes into that folder of the data folder. The Book's `last_modified`
   * does not move. Calibre's own failure is a `server_error` with its message.
   */
  addDataFile(call: AddDataFileCall): Promise<Result<DataFile[], ContentServerError>>;
  /**
   * Add one file as a new Book (`/cdb/add-book`); Calibre reads its title and authors from the
   * file. With `allowDuplicate` false, Calibre adds nothing when a Book with the same title and
   * authors exists, and names those Books. A file over Calibre's body limit is `upload_too_large`.
   */
  addBook(
    libraryId: string,
    file: UploadFile,
    allowDuplicate: boolean,
  ): Promise<Result<UploadAnswer, ContentServerError>>;
  /**
   * Move Books to Calibre's trash (`/cdb/delete-books`), every id in one request. Calibre answers
   * the same for an id no Book has, so a caller that must know establishes existence first. A 500
   * is `write_unconfirmed`: Calibre can fail moving a file to the trash after the delete (ADR-0025).
   */
  deleteBooks(libraryId: string, ids: readonly number[]): Promise<Result<void, ContentServerError>>;
  /**
   * Rename or remove one Category item on every Book that carries it, or only on those its `query`
   * finds (`/cdb/cmd/items/0`, Calibre 9.18 and newer; an older one is `calibre_too_old`). The answer
   * is how many Books Calibre changed; its own refusal is a `server_error` with Calibre's message.
   */
  changeCategoryItem(libraryId: string, change: CategoryItemChange): Promise<Result<number, ContentServerError>>;
  /**
   * Store a Saved search (`/cdb/cmd/saved_searches/0`, `add`, Calibre 9.18 and newer; an older one is
   * `calibre_too_old`). As #497 recorded on Calibre 9.21: a name the Library has is replaced without a
   * word, a name that differs only in case is a second entry, and an expression Calibre cannot parse, one
   * with an unknown name or a template is refused, a `server_error` with its message. The first Saved
   * search of a running Library makes its Categories answer 500 until Calibre restarts.
   */
  addSavedSearch(libraryId: string, definition: NamedDefinition): Promise<Result<void, ContentServerError>>;
  /**
   * Remove one Saved search by its exact name (`/cdb/cmd/saved_searches/0`, `remove`). Calibre answers
   * the same for a name the Library lacks, so a caller that must know looks it up first (#497).
   */
  removeSavedSearch(libraryId: string, name: string): Promise<Result<void, ContentServerError>>;
  /**
   * Store a Virtual library (`/cdb/cmd/virtual_libraries/0`, `add`, Calibre 9.18 and newer; an older one
   * is `calibre_too_old`). As #497 recorded on Calibre 9.21: names are case-sensitive; without `replace` a
   * name the Library has is refused. That refusal, and one of an expression Calibre cannot parse, with an
   * unknown name or a template, is a `server_error` with its words.
   */
  addVirtualLibrary(
    libraryId: string,
    definition: NamedDefinition & { replace: boolean },
  ): Promise<Result<void, ContentServerError>>;
  /**
   * Rename one Virtual library (`rename`). Calibre carries the "Virtual library on startup" choice to the
   * new name; an unknown name or a taken new one is a `server_error` with its words (#497).
   */
  renameVirtualLibrary(libraryId: string, name: string, newName: string): Promise<Result<void, ContentServerError>>;
  /**
   * Remove one Virtual library by its exact name (`remove`). Calibre clears a startup choice that names
   * it; a name the Library lacks is a `server_error` with its words (#497).
   */
  removeVirtualLibrary(libraryId: string, name: string): Promise<Result<void, ContentServerError>>;
}

/** One set-fields write: which Book, the changes it sends, and the Book's custom rating columns. */
export interface SetFieldsCall {
  libraryId: string;
  bookId: number;
  changes: FieldChanges;
  /** The Book's custom rating columns (`#my_rating`): their values are in stars, as the Book's own rating (#398). */
  ratingColumns?: readonly string[];
  /** A new cover, JPEG or PNG, sent as set-fields' `cover` Field (#489). */
  cover?: BookCover;
}

/** One file uploaded to a Book: the Book, and the file's bytes. */
interface BookFileUpload {
  libraryId: string;
  bookId: number;
  bytes: Uint8Array;
}

/** One Format added to a Book: its name (`EPUB`, in any case) and the file. */
export interface AddFormatCall extends BookFileUpload {
  format: string;
}

/** One Data file added to a Book: its name inside the Book's data folder, and the file. */
export interface AddDataFileCall extends BookFileUpload {
  name: string;
}

/** DI token for {@link ContentServerWrites}. */
export const CONTENT_SERVER_WRITES = Symbol("ContentServerWrites");

/**
 * DI tokens of the ports that change a Library. A port either reads or writes, so a tool with
 * `readOnlyHint: true` must never reach one of these (ADR-0008); test/catalog/read-only.test.ts
 * checks it. A write port's token is listed here when the port is declared.
 */
export const WRITE_PORTS: readonly symbol[] = [CONTENT_SERVER_WRITES];
