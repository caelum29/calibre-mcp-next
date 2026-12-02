// The Confirmation of a Preview (GLOSSARY, ADR-0003 point 2): a token that carries what the Preview
// showed (its Library, the ids asked for, each Book's last_modified, a digest of the change) with an expiry, signed through
// the Signer port because it comes back from the client. A search Selection's token carries the query,
// its count and one digest of the Books instead, so it stays small for 500 Books (ADR-0035, #244). Pure.
import { fromBase64Url, toBase64Url } from "../kernel/base64url.js";
import type { JsonObject } from "../kernel/json.js";
import { err, ok, type Result } from "../kernel/result.js";

/** What the Confirmation needs of a signer; the Signer port (src/app/ports/runtime.ts) extends it, as domain/ cannot import a port. */
export interface ConfirmationSigner {
  sign(payload: string): string;
  verify(payload: string, signature: string): boolean;
}

/** Which Write call a Confirmation is for, so one call's Confirmation never applies another's change. */
export type ConfirmationPurpose = "remove_books" | "update_books";

/** Every purpose a token may name; a new Write call that confirms adds its own here. */
const PURPOSES: readonly unknown[] = ["remove_books", "update_books"] satisfies readonly ConfirmationPurpose[];

const isPurpose = (value: unknown): value is ConfirmationPurpose => PURPOSES.includes(value);

/** One Book as the Preview showed it: a later last_modified means it changed since. */
export interface PreviewedBook {
  id: number;
  lastModified: string;
}

/** What a Preview showed, as its Confirmation carries it. */
export interface Confirmation {
  purpose: ConfirmationPurpose;
  libraryId: string;
  /** Every id the call asked for, found or not. */
  ids: number[];
  /** The Books the Preview found, with their versions. */
  books: PreviewedBook[];
  /** Digest of the call's change, for a call that carries one (calibre_update_books). */
  change?: string | undefined;
  /** Milliseconds since the epoch from which the Confirmation is refused. */
  expiresAt: number;
}

/** What the Preview of a search Selection showed: the query, how many Books it found, their digest (ADR-0035). */
export interface SearchConfirmation {
  purpose: ConfirmationPurpose;
  libraryId: string;
  query: string;
  /** How many Books the search found. */
  found: number;
  /** {@link selectionDigest} of those Books. */
  digest: string;
  /** Digest of the call's change. */
  change: string;
  /** Milliseconds since the epoch from which the Confirmation is refused. */
  expiresAt: number;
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
    };

/** A signed Confirmation and the moment it expires. */
export interface IssuedConfirmation {
  token: string;
  expiresAt: number;
}

/** What changed since a Preview: Books edited (a later last_modified) and Books no longer there. */
export interface PreviewChanges {
  changed: number[];
  gone: number[];
}

/** Bump when the token's shape changes: older tokens are then refused, never misread (2: the search shape, #244). */
const VERSION = 2;

/** The signed token of `preview`, valid for CONFIRMATION_TTL_MS from `now`. */
export function issueConfirmation(
  signer: ConfirmationSigner,
  preview: Omit<Confirmation, "expiresAt">,
  now: number,
): IssuedConfirmation {
  return signed(signer, now, (expiresAt) => ({
    v: VERSION,
    purpose: preview.purpose,
    libraryId: preview.libraryId,
    ids: preview.ids,
    books: preview.books.map((book) => [book.id, book.lastModified]),
    ...(preview.change !== undefined && { change: preview.change }),
    expiresAt,
  }));
}

/** The signed token of a search Preview, valid for CONFIRMATION_TTL_MS from `now`. */
export function issueSearchConfirmation(
  signer: ConfirmationSigner,
  preview: Omit<SearchConfirmation, "expiresAt">,
  now: number,
): IssuedConfirmation {
  const { purpose, libraryId, query, found, digest, change } = preview;
  return signed(signer, now, (expiresAt) => ({
    v: VERSION,
    purpose,
    libraryId,
    query,
    found,
    digest,
    change,
    expiresAt,
  }));
}

function signed(signer: ConfirmationSigner, now: number, claims: (expiresAt: number) => object): IssuedConfirmation {
  const expiresAt = now + CONFIRMATION_TTL_MS;
  const payload = toBase64Url(JSON.stringify(claims(expiresAt)));
  // The signature covers the encoded text, so no character of the token can change unnoticed.
  return { token: `${payload}.${signer.sign(payload)}`, expiresAt };
}

const UNREADABLE = { code: "confirmation_invalid", reason: "unreadable" } as const;

/** What a book_ids token's Preview showed, once its signature, shape, purpose and expiry check out. */
export function readConfirmation(
  signer: ConfirmationSigner,
  token: string,
  expected: { purpose: ConfirmationPurpose; now: number },
): Result<Confirmation, ConfirmationRefused> {
  const read = readSelectionConfirmation(signer, token, expected);
  if (!read.ok) return read;
  // A search token is never a book_ids one: calibre_remove_books has no search Selection.
  return isSearchConfirmation(read.value) ? err(UNREADABLE) : ok(read.value);
}

/** What a token of either Selection shape holds, once its signature, shape, purpose and expiry check out. */
export function readSelectionConfirmation(
  signer: ConfirmationSigner,
  token: string,
  expected: { purpose: ConfirmationPurpose; now: number },
): Result<Confirmation | SearchConfirmation, ConfirmationRefused> {
  const dot = token.indexOf(".");
  const payload = token.slice(0, dot);
  if (dot < 0 || !signer.verify(payload, token.slice(dot + 1))) return err(UNREADABLE);
  const confirmation = claimsOf(payload);
  if (confirmation?.purpose !== expected.purpose) return err(UNREADABLE);
  if (expected.now >= confirmation.expiresAt) return err({ code: "confirmation_invalid", reason: "expired" });
  return ok(confirmation);
}

/** Whether a Confirmation is a search Selection's. */
export const isSearchConfirmation = (
  confirmation: Confirmation | SearchConfirmation,
): confirmation is SearchConfirmation => "query" in confirmation;

const isId = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) > 0;

const isBook = (value: unknown): value is [number, string] =>
  Array.isArray(value) && value.length === 2 && isId(value[0]) && typeof value[1] === "string";

// JSON.parse answers `any`: narrowed once here, at the boundary; an array fails the version check below.
const isClaims = (value: unknown): value is JsonObject => typeof value === "object" && value !== null;

/** The Confirmation a signed payload holds; undefined when it is not one this version wrote. */
function claimsOf(payload: string): Confirmation | SearchConfirmation | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(fromBase64Url(payload));
  } catch {
    return undefined;
  }
  if (!isClaims(parsed)) return undefined;
  const { v, purpose, libraryId, expiresAt } = parsed;
  const valid = v === VERSION && isPurpose(purpose) && typeof libraryId === "string" && Number.isSafeInteger(expiresAt);
  if (!valid) return undefined;
  const common = { purpose, libraryId, expiresAt: Number(expiresAt) };
  return "query" in parsed ? searchClaimsOf(parsed, common) : idClaimsOf(parsed, common);
}

type CommonClaims = Pick<Confirmation, "purpose" | "libraryId" | "expiresAt">;

function idClaimsOf({ ids, books, change }: JsonObject, common: CommonClaims): Confirmation | undefined {
  const valid =
    Array.isArray(ids) &&
    ids.every(isId) &&
    Array.isArray(books) &&
    books.every(isBook) &&
    (change === undefined || typeof change === "string");
  if (!valid) return undefined;
  return {
    ...common,
    ids,
    books: books.map(([id, lastModified]) => ({ id, lastModified })),
    ...(typeof change === "string" && { change }),
  };
}

function searchClaimsOf(
  { query, found, digest, change }: JsonObject,
  common: CommonClaims,
): SearchConfirmation | undefined {
  const valid =
    typeof query === "string" &&
    Number.isSafeInteger(found) &&
    typeof digest === "string" &&
    typeof change === "string";
  return valid ? { ...common, query, found: Number(found), digest, change } : undefined;
}

const idSet = (ids: readonly number[]): string => [...new Set(ids)].toSorted((a, b) => a - b).join(",");

/** Whether a call asks for exactly the ids its Confirmation's Preview was for, in any order. */
export function confirmsCall(confirmation: Confirmation, ids: readonly number[], change?: string): boolean {
  return idSet(confirmation.ids) === idSet(ids) && confirmation.change === change;
}

/** The Previewed Books whose last_modified moved since the Preview, and those no longer there. */
export function changesSincePreview(confirmation: Confirmation, current: readonly PreviewedBook[]): PreviewChanges {
  const now = new Map(current.map((book) => [book.id, book.lastModified]));
  const changed: number[] = [];
  const gone: number[] = [];
  for (const { id, lastModified } of confirmation.books) {
    const seen = now.get(id);
    if (seen === undefined) gone.push(id);
    else if (seen !== lastModified) changed.push(id);
  }
  return { changed, gone };
}

/** The digest of a call's change in its canonical form, keyed so the model cannot make one. */
export function changeDigest(signer: ConfirmationSigner, canonical: string): string {
  // ":" is no base64url character, so a digest is never the signature of a token's payload.
  return signer.sign(`change:${canonical}`);
}

/** One keyed digest of every (Book id, last_modified) pair, in id order: any Book added, gone or changed alters it. */
export function selectionDigest(signer: ConfirmationSigner, books: readonly PreviewedBook[]): string {
  const pairs = books.map((book) => [book.id, book.lastModified]).toSorted(([a], [b]) => Number(a) - Number(b));
  // Its own prefix, as changeDigest's, so a digest is never the signature of another payload.
  return signer.sign(`selection:${JSON.stringify(pairs)}`);
}

/** Whether the search now finds another number of Books than its Preview, or Books of another digest. */
export function searchChangedSincePreview(confirmation: SearchConfirmation, found: number, digest: string): boolean {
  return found !== confirmation.found || digest !== confirmation.digest;
}

/** The shapes a Confirmation of each purpose may have: a new Write call that confirms adds its row here. */
const SHAPES = { remove_books: ["books"], update_books: ["books", "search"] } as const;

type ShapeFor<P extends ConfirmationPurpose> = (typeof SHAPES)[P][number];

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

/** What a Confirmation binds, tagged by its shape. */
export type ConfirmationBinding = BooksBinding | SearchBinding;

/** The bindings a Confirmation of one purpose may hold. */
export type BindingFor<P extends ConfirmationPurpose> = Extract<ConfirmationBinding, { shape: ShapeFor<P> }>;

/** What a Preview showed, for its Confirmation to bind in the shape named. */
export interface PreviewToBind<P extends ConfirmationPurpose> {
  purpose: P;
  shape: ShapeFor<P>;
  libraryId: string;
  /** {@link callDigest} of the call the Preview is for. */
  call: string;
  /** The Books the Preview found, with their versions. */
  books: readonly PreviewedBook[];
}

/** The refusal of a Confirmation that is another call's, or another Library's (ADR-0026). */
export const OTHER_CALL = { code: "confirmation_invalid", reason: "other_call" } as const;

/** What one call asks for: its Books by id or by query, and its change in canonical form. */
export type ConfirmedCall = { ids: readonly number[]; change?: string } | { query: string; change: string };

/** One keyed digest of a call's arguments, the same for the same ids in any order, repeats ignored. */
export function callDigest(signer: ConfirmationSigner, call: ConfirmedCall): string {
  const canonical = "ids" in call ? { ...call, ids: [...new Set(call.ids)].toSorted((a, b) => a - b) } : call;
  // ":" is no base64url character, so a digest is never the signature of a token's payload.
  return signer.sign(`call:${JSON.stringify(canonical)}`);
}

const BINDING_VERSION = 3;

/** The signed token of a Preview, valid for CONFIRMATION_TTL_MS from `now`. */
export function issueBinding<P extends ConfirmationPurpose>(
  signer: ConfirmationSigner,
  { purpose, shape, libraryId, call, books }: PreviewToBind<P>,
  now: number,
): IssuedConfirmation {
  const shown =
    shape === "books"
      ? { books: books.map((book) => [book.id, book.lastModified]) }
      : { found: books.length, digest: booksDigest(signer, books) };
  return signed(signer, now, (expiresAt) => ({
    v: BINDING_VERSION,
    purpose,
    shape,
    libraryId,
    call,
    ...shown,
    expiresAt,
  }));
}

/** The binding a token holds, once its signature, shape, purpose, expiry and call check out. */
export function readBinding<P extends ConfirmationPurpose>(
  signer: ConfirmationSigner,
  token: string,
  expected: { purpose: P; call: string; now: number },
): Result<BindingFor<P>, ConfirmationRefused> {
  const dot = token.indexOf(".");
  const payload = token.slice(0, dot);
  if (dot < 0 || !signer.verify(payload, token.slice(dot + 1))) return err(UNREADABLE);
  const binding = bindingOf(payload, expected.purpose);
  if (!binding || !hasShapeFor(expected.purpose, binding)) return err(UNREADABLE);
  if (expected.now >= binding.expiresAt) return err({ code: "confirmation_invalid", reason: "expired" });
  return binding.call === expected.call ? ok(binding) : err(OTHER_CALL);
}

/** Whether a binding has a shape that a Confirmation of `purpose` may have. */
function hasShapeFor<P extends ConfirmationPurpose>(
  purpose: P,
  binding: ConfirmationBinding,
): binding is BindingFor<P> {
  const shapes: readonly string[] = SHAPES[purpose];
  return shapes.includes(binding.shape);
}

/** The binding a signed payload holds for `purpose`; undefined when it is not one this version wrote. */
function bindingOf(payload: string, purpose: ConfirmationPurpose): ConfirmationBinding | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(fromBase64Url(payload));
  } catch {
    return undefined;
  }
  if (!isClaims(parsed) || parsed["v"] !== BINDING_VERSION || parsed["purpose"] !== purpose) return undefined;
  const { libraryId, call, expiresAt } = parsed;
  if (typeof libraryId !== "string" || typeof call !== "string" || !Number.isSafeInteger(expiresAt)) return undefined;
  const base = { purpose, libraryId, call, expiresAt: Number(expiresAt) };
  switch (parsed["shape"]) {
    case "books":
      return booksBindingOf(parsed, base);
    case "search":
      return searchBindingOf(parsed, base);
    default:
      return undefined;
  }
}

function booksBindingOf({ books }: JsonObject, base: BindingBase): BooksBinding | undefined {
  if (!Array.isArray(books) || !books.every(isBook)) return undefined;
  return { ...base, shape: "books", books: books.map(([id, lastModified]) => ({ id, lastModified })) };
}

function searchBindingOf({ found, digest }: JsonObject, base: BindingBase): SearchBinding | undefined {
  if (!Number.isSafeInteger(found) || typeof digest !== "string") return undefined;
  return { ...base, shape: "search", found: Number(found), digest };
}

/** One keyed digest of every (Book id, last_modified) pair, in id order: any Book added, gone or changed alters it. */
function booksDigest(signer: ConfirmationSigner, books: readonly PreviewedBook[]): string {
  const pairs = books.toSorted((a, b) => a.id - b.id).map((book) => [book.id, book.lastModified]);
  // Its own prefix, as callDigest's, so a digest is never the signature of another payload.
  return signer.sign(`selection:${JSON.stringify(pairs)}`);
}

/** What the use-case read again for an accepted Confirmation: how many Books it found, and the Books read. */
export interface ReadAgain {
  found: number;
  books: readonly { id: number; lastModified?: string | undefined }[];
}

/** Whether the human's yes still holds for what was read again, or why it does not. */
export function heldSince(
  _signer: ConfirmationSigner,
  _binding: ConfirmationBinding,
  _now: ReadAgain,
): "held" | ConfirmationRefused {
  throw new Error("not implemented");
}
