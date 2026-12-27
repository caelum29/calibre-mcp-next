// The Confirmation of a Preview (GLOSSARY, ADR-0003 point 2): a token that carries what the Preview
// showed under an explicit shape (each Book's last_modified, or for a search the count and one digest
// of the Books, so it stays small for 500: ADR-0035), its Library, one digest of the call and an
// expiry, signed through the Signer port because it comes back from the client; a Folder import's binds
// the folder's file count and size instead (#574), a Saved search's its name and expression (#499). Three operations:
// issue a binding's token, read one for a call, and judge whether its yes still holds (#288). Pure.
import { distinctBookIds, type ResolvedBookRef } from "../book/book-ref.js";
import { fromBase64Url, toBase64Url } from "../kernel/base64url.js";
import type { JsonObject } from "../kernel/json.js";
import { err, ok, type Result } from "../kernel/result.js";
import type { NamedDefinition } from "../library/named-searches.js";

/** What the Confirmation needs of a signer; the Signer port (src/app/ports/runtime.ts) extends it, as domain/ cannot import a port. */
export interface ConfirmationSigner {
  sign(payload: string): string;
  verify(payload: string, signature: string): boolean;
}

/** The shapes a Confirmation of each purpose may have; a new Write call that confirms adds its row here. */
const SHAPES = {
  remove_books: ["books"],
  merge_books: ["books"],
  update_books: ["books", "search"],
  rename_category_item: ["carriers"],
  remove_category_item: ["carriers"],
  add_books: ["folder"],
  remove_saved_search: ["definition"],
  remove_virtual_library: ["definition"],
} as const;

/** Which Write call a Confirmation is for, so one call's Confirmation never applies another's change. */
export type ConfirmationPurpose = keyof typeof SHAPES;

type ShapeFor<P extends ConfirmationPurpose> = (typeof SHAPES)[P][number];

/** One Book as the Preview showed it: a later last_modified means it changed since. */
interface PreviewedBook {
  id: number;
  lastModified: string;
}

/** What every shape binds. */
interface BindingBase {
  purpose: ConfirmationPurpose;
  libraryId: string;
  /** {@link callDigest} of the call the Preview was for. */
  call: string;
  /** Milliseconds since the epoch from which the Confirmation is refused. */
  expiresAt: number;
}

/** Binds each Book of the Preview by its id and last_modified. */
export interface BooksBinding extends BindingBase {
  shape: "books";
  books: PreviewedBook[];
}

/** Binds the Books a search found by their count and one digest, so it stays small for 500 Books (ADR-0035). */
export interface SearchBinding extends BindingBase {
  shape: "search";
  found: number;
  digest: string;
}

/** Binds the Books that carry a Category item by their count and one digest of their ids, no last_modified (ADR-0037). */
export interface CarriersBinding extends BindingBase {
  shape: "carriers";
  found: number;
  digest: string;
}

/** Binds a folder by how many ebook files it holds and their total size; the call's digest names the folder (#574). */
export interface FolderBinding extends BindingBase {
  shape: "folder";
  files: number;
  bytes: number;
}

/** Binds a named definition (a Saved search or a Virtual library, ADR-0044) by its name and one digest of its expression (#499). */
export interface DefinitionBinding extends BindingBase {
  shape: "definition";
  name: string;
  digest: string;
}

/** What a Confirmation binds, tagged by its shape. */
export type ConfirmationBinding = BooksBinding | SearchBinding | CarriersBinding | FolderBinding | DefinitionBinding;

/** The bindings a Confirmation of one purpose may hold. */
export type BindingFor<P extends ConfirmationPurpose> = Extract<ConfirmationBinding, { shape: ShapeFor<P> }>;

/** The Books a Preview found, as each shape binds them: with their versions, or by id alone. */
type PreviewedBooks =
  | { shape: "books"; books: readonly PreviewedBook[] }
  | { shape: "search"; books: readonly PreviewedBook[] }
  | { shape: "carriers"; bookIds: readonly number[] }
  | ({ shape: "folder" } & FolderSize)
  | ({ shape: "definition" } & NamedDefinition);

/** What a Preview of one purpose showed, in a shape its Confirmation may have. */
export type PreviewShown<P extends ConfirmationPurpose> = Extract<PreviewedBooks, { shape: ShapeFor<P> }>;

/** What a Preview showed, for its Confirmation to bind in the shape named. */
export type PreviewToBind<P extends ConfirmationPurpose> = {
  purpose: P;
  libraryId: string;
  /** {@link callDigest} of the call the Preview is for. */
  call: string;
} & PreviewShown<P>;

/** A folder's ebook files: how many, and their total size in bytes. */
export interface FolderSize {
  files: number;
  bytes: number;
}

/** How long a Preview can wait for its Confirmation: a human reads it, so minutes, not seconds. */
export const CONFIRMATION_TTL_MS = 10 * 60_000;

/** Why a Confirmation does not apply; the model's next step is the same for each: a new Preview. */
export type ConfirmationRefused =
  | { code: "confirmation_invalid"; reason: "unreadable" | "expired" | "other_call" }
  | {
      code: "confirmation_invalid";
      reason: "books_changed";
      changed: number[];
      gone: number[];
      /** For a search Selection: how many Books it found at the Preview and now; its digest names no Book. */
      found?: { previewed: number; now: number };
    }
  | { code: "confirmation_invalid"; reason: "folder_changed"; previewed: FolderSize; now: FolderSize }
  | { code: "confirmation_invalid"; reason: "definition_changed"; name: string; now: "replaced" | "gone" };

/** A signed Confirmation and the moment it expires. */
export interface IssuedConfirmation {
  token: string;
  expiresAt: number;
}

/** The refusal of a Confirmation that is another call's, or another Library's (ADR-0026). */
export const OTHER_CALL = { code: "confirmation_invalid", reason: "other_call" } as const satisfies ConfirmationRefused;

/** What one call asks for: its Books by id or by query, and its change in canonical form. */
export type ConfirmedCall =
  | { ids: readonly ResolvedBookRef[]; change?: string }
  | { query: string; change: string }
  // A Category item call names no Selection: its change names the item (ADR-0037).
  | { change: string };

const byId = (a: number, b: number): number => a - b;

/** One keyed digest of a call's arguments, the same for the same ids in any order, repeats ignored. */
export function callDigest(signer: ConfirmationSigner, call: ConfirmedCall): string {
  // Named one by one, so no key order or extra key of a call's object reaches the digest.
  const selection = "ids" in call ? { ids: distinctBookIds(call.ids) } : "query" in call ? { query: call.query } : {};
  // ":" is no base64url character, so a digest is never the signature of a token's payload.
  return signer.sign(`call:${JSON.stringify({ ...selection, change: call.change })}`);
}

/** The digest of a Folder import: its real path and options; the Library is the binding's. */
export const folderCallDigest = (
  signer: ConfirmationSigner,
  {
    folder,
    allowDuplicate,
    tagsFromFolders,
  }: { folder: string; allowDuplicate: boolean; tagsFromFolders?: boolean | undefined },
): string =>
  // an option that is off leaves the digest as it was, so it names only what the run changes
  callDigest(signer, {
    change: JSON.stringify({ folder, allowDuplicate, ...(tagsFromFolders && { tagsFromFolders }) }),
  });

/** The digest of a call that removes one named definition; the kind is the binding's purpose. */
export const definitionCallDigest = (signer: ConfirmationSigner, name: string): string =>
  callDigest(signer, { change: JSON.stringify({ name }) });

/** Bump when the token's claims change: older tokens are then refused, never misread (3: an explicit shape and the call's digest, #288). */
const VERSION = 3;

const UNREADABLE = { code: "confirmation_invalid", reason: "unreadable" } as const;

/** The signed token of a Preview, valid for CONFIRMATION_TTL_MS from `now`. */
export function issueBinding<P extends ConfirmationPurpose>(
  signer: ConfirmationSigner,
  preview: PreviewToBind<P>,
  now: number,
): IssuedConfirmation {
  const { purpose, shape, libraryId, call } = preview;
  const expiresAt = now + CONFIRMATION_TTL_MS;
  const shown = shownBooks(signer, preview);
  const payload = toBase64Url(JSON.stringify({ v: VERSION, purpose, shape, libraryId, call, ...shown, expiresAt }));
  // The signature covers the encoded text, so no character of the token can change unnoticed.
  return { token: `${payload}.${signer.sign(payload)}`, expiresAt };
}

/** What a token holds of the Books a Preview showed, in their shape. */
function shownBooks(signer: ConfirmationSigner, shown: PreviewedBooks): JsonObject {
  switch (shown.shape) {
    case "books":
      return { books: shown.books.map((book) => [book.id, book.lastModified]) };
    case "search":
      return { found: shown.books.length, digest: booksDigest(signer, shown.books) };
    case "carriers":
      return { found: shown.bookIds.length, digest: idsDigest(signer, shown.bookIds) };
    case "folder":
      return { files: shown.files, bytes: shown.bytes };
    case "definition":
      return { name: shown.name, digest: expressionDigest(signer, shown.expression) };
  }
}

/**
 * The binding a token holds, once its signature, shape, purpose, expiry and call check out. Without `call`
 * the call is not checked: who leaves it out must check it before the binding applies anything.
 */
export function readBinding<P extends ConfirmationPurpose>(
  signer: ConfirmationSigner,
  token: string,
  expected: { purpose: P; call?: string; now: number },
): Result<BindingFor<P>, ConfirmationRefused> {
  const dot = token.indexOf(".");
  const payload = token.slice(0, dot);
  if (dot < 0 || !signer.verify(payload, token.slice(dot + 1))) return err(UNREADABLE);
  const binding = bindingOf(payload, expected.purpose);
  if (!binding || !hasShapeFor(expected.purpose, binding)) return err(UNREADABLE);
  if (expected.now >= binding.expiresAt) return err({ code: "confirmation_invalid", reason: "expired" });
  return expected.call === undefined || binding.call === expected.call ? ok(binding) : err(OTHER_CALL);
}

/** Whether a binding has a shape that a Confirmation of `purpose` may have. */
function hasShapeFor<P extends ConfirmationPurpose>(
  purpose: P,
  binding: ConfirmationBinding,
): binding is BindingFor<P> {
  const shapes: readonly string[] = SHAPES[purpose];
  return shapes.includes(binding.shape);
}

const isId = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) > 0;

const isBook = (value: unknown): value is [number, string] =>
  Array.isArray(value) && value.length === 2 && isId(value[0]) && typeof value[1] === "string";

// JSON.parse answers `any`: narrowed once here, at the boundary; an array fails the version check below.
const isClaims = (value: unknown): value is JsonObject => typeof value === "object" && value !== null;

/** The binding a signed payload holds for `purpose`; undefined when it is not one this version wrote. */
function bindingOf(payload: string, purpose: ConfirmationPurpose): ConfirmationBinding | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(fromBase64Url(payload));
  } catch {
    return undefined;
  }
  if (!isClaims(parsed) || parsed["v"] !== VERSION || parsed["purpose"] !== purpose) return undefined;
  const { libraryId, call, expiresAt } = parsed;
  if (typeof libraryId !== "string" || typeof call !== "string" || !Number.isSafeInteger(expiresAt)) return undefined;
  const base = { purpose, libraryId, call, expiresAt: Number(expiresAt) };
  switch (parsed["shape"]) {
    case "books":
      return booksBindingOf(parsed, base);
    case "search":
    case "carriers":
      return digestBindingOf(parsed, parsed["shape"], base);
    case "folder":
      return folderBindingOf(parsed, base);
    case "definition":
      return definitionBindingOf(parsed, base);
    default:
      return undefined;
  }
}

function booksBindingOf({ books }: JsonObject, base: BindingBase): BooksBinding | undefined {
  if (!Array.isArray(books) || !books.every(isBook)) return undefined;
  return { ...base, shape: "books", books: books.map(([id, lastModified]) => ({ id, lastModified })) };
}

function digestBindingOf(
  { found, digest }: JsonObject,
  shape: "search" | "carriers",
  base: BindingBase,
): SearchBinding | CarriersBinding | undefined {
  if (!Number.isSafeInteger(found) || typeof digest !== "string") return undefined;
  return { ...base, shape, found: Number(found), digest };
}

function folderBindingOf({ files, bytes }: JsonObject, base: BindingBase): FolderBinding | undefined {
  if (!isSize(files) || !isSize(bytes)) return undefined;
  return { ...base, shape: "folder", files, bytes };
}

function definitionBindingOf({ name, digest }: JsonObject, base: BindingBase): DefinitionBinding | undefined {
  if (typeof name !== "string" || typeof digest !== "string") return undefined;
  return { ...base, shape: "definition", name, digest };
}

const isSize = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0;

/** Whether the human's yes still holds: the folder holds as many files of the same total size as the Preview showed. */
export function folderHeld(binding: FolderBinding, now: FolderSize): "held" | ConfirmationRefused {
  if (now.files === binding.files && now.bytes === binding.bytes) return "held";
  const previewed = { files: binding.files, bytes: binding.bytes };
  return {
    code: "confirmation_invalid",
    reason: "folder_changed",
    previewed,
    now: { files: now.files, bytes: now.bytes },
  };
}

/** Whether the human's yes still holds: the Library has the definition with the expression the Preview showed. */
export function definitionHeld(
  signer: ConfirmationSigner,
  binding: DefinitionBinding,
  now: NamedDefinition | undefined,
): "held" | ConfirmationRefused {
  if (now !== undefined && expressionDigest(signer, now.expression) === binding.digest) return "held";
  return {
    code: "confirmation_invalid",
    reason: "definition_changed",
    name: binding.name,
    now: now === undefined ? "gone" : "replaced",
  };
}

/** One keyed digest of an expression, so the token stays short for a long one. */
const expressionDigest = (signer: ConfirmationSigner, expression: string): string =>
  signer.sign(`definition:${expression}`);

/** What the use-case read again for an accepted Confirmation: how many Books it found, and the Books read. */
interface ReadAgain {
  found: number;
  books: readonly { id: number; lastModified?: string | undefined }[];
}

/** Whether the human's yes still holds for what was read again, or the refusal to answer with. */
export function heldSince(
  signer: ConfirmationSigner,
  binding: BooksBinding | SearchBinding,
  now: ReadAgain,
): "held" | ConfirmationRefused {
  return binding.shape === "books" ? booksHeld(binding, now) : searchHeld(signer, binding, now);
}

function booksHeld(binding: BooksBinding, now: ReadAgain): "held" | ConfirmationRefused {
  const current = new Map(now.books.map((book) => [book.id, book.lastModified]));
  const gone = binding.books.filter((book) => !current.has(book.id));
  const changed = binding.books.filter((book) => current.has(book.id) && current.get(book.id) !== book.lastModified);
  if (changed.length === 0 && gone.length === 0) return "held";
  return booksChanged({ changed: changed.map((book) => book.id), gone: gone.map((book) => book.id) });
}

function searchHeld(signer: ConfirmationSigner, binding: SearchBinding, now: ReadAgain): "held" | ConfirmationRefused {
  if (now.found === binding.found && booksDigest(signer, now.books) === binding.digest) return "held";
  // The digest names no Book, so the counts are what the refusal can name.
  return booksChanged({ changed: [], gone: [], found: { previewed: binding.found, now: now.found } });
}

const booksChanged = (
  named: Omit<Extract<ConfirmationRefused, { reason: "books_changed" }>, "code" | "reason">,
): ConfirmationRefused => ({ code: "confirmation_invalid", reason: "books_changed", ...named });

/** One keyed digest of every (Book id, last_modified) pair, in id order: any Book added, gone or changed alters it. */
function booksDigest(signer: ConfirmationSigner, books: ReadAgain["books"]): string {
  const pairs = books.toSorted((a, b) => a.id - b.id).map((book) => [book.id, book.lastModified]);
  // Its own prefix, as callDigest's, so a digest is never the signature of another payload.
  return signer.sign(`selection:${JSON.stringify(pairs)}`);
}

/** Whether the human's yes still holds: the same Books carry the item as at the Preview (ADR-0037). */
export function carriersHeld(signer: ConfirmationSigner, binding: CarriersBinding, ids: readonly number[]): boolean {
  return ids.length === binding.found && idsDigest(signer, ids) === binding.digest;
}

/** One keyed digest of Book ids in any order; last_modified is left out, as `items` overwrites no other value. */
function idsDigest(signer: ConfirmationSigner, ids: readonly number[]): string {
  return signer.sign(`carriers:${JSON.stringify(ids.toSorted(byId))}`);
}
