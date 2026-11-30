// The Confirmation of a Preview (GLOSSARY, ADR-0003 point 2): a token that carries what the Preview
// showed (its Library, the ids asked for, each Book's last_modified, a digest of the change) with an expiry, signed through
// the Signer port because it comes back from the client. Pure: the use-case passes in the Signer.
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

/** How long a Preview can wait for its Confirmation: a human reads it, so minutes, not seconds. */
export const CONFIRMATION_TTL_MS = 10 * 60_000;

/** Why a Confirmation does not apply; the model's next step is the same for each: a new Preview. */
export type ConfirmationRefused =
  | { code: "confirmation_invalid"; reason: "unreadable" | "expired" | "other_call" }
  | { code: "confirmation_invalid"; reason: "books_changed"; changed: number[]; gone: number[] };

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

/** Bump when the token's shape changes: older tokens are then refused, never misread. */
const VERSION = 1;

/** The signed token of `preview`, valid for CONFIRMATION_TTL_MS from `now`. */
export function issueConfirmation(
  signer: ConfirmationSigner,
  preview: Omit<Confirmation, "expiresAt">,
  now: number,
): IssuedConfirmation {
  const expiresAt = now + CONFIRMATION_TTL_MS;
  const claims = {
    v: VERSION,
    purpose: preview.purpose,
    libraryId: preview.libraryId,
    ids: preview.ids,
    books: preview.books.map((book) => [book.id, book.lastModified]),
    ...(preview.change !== undefined && { change: preview.change }),
    expiresAt,
  };
  const payload = toBase64Url(JSON.stringify(claims));
  // The signature covers the encoded text, so no character of the token can change unnoticed.
  return { token: `${payload}.${signer.sign(payload)}`, expiresAt };
}

const UNREADABLE = { code: "confirmation_invalid", reason: "unreadable" } as const;

/** What a token's Preview showed, once its signature, shape, purpose and expiry check out. */
export function readConfirmation(
  signer: ConfirmationSigner,
  token: string,
  expected: { purpose: ConfirmationPurpose; now: number },
): Result<Confirmation, ConfirmationRefused> {
  const dot = token.indexOf(".");
  const payload = token.slice(0, dot);
  if (dot < 0 || !signer.verify(payload, token.slice(dot + 1))) return err(UNREADABLE);
  const confirmation = claimsOf(payload);
  if (confirmation?.purpose !== expected.purpose) return err(UNREADABLE);
  if (expected.now >= confirmation.expiresAt) return err({ code: "confirmation_invalid", reason: "expired" });
  return ok(confirmation);
}

const isId = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) > 0;

const isBook = (value: unknown): value is [number, string] =>
  Array.isArray(value) && value.length === 2 && isId(value[0]) && typeof value[1] === "string";

// JSON.parse answers `any`: narrowed once here, at the boundary; an array fails the version check below.
const isClaims = (value: unknown): value is JsonObject => typeof value === "object" && value !== null;

/** The Confirmation a signed payload holds; undefined when it is not one this version wrote. */
function claimsOf(payload: string): Confirmation | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(fromBase64Url(payload));
  } catch {
    return undefined;
  }
  if (!isClaims(parsed)) return undefined;
  const { v, purpose, libraryId, ids, books, change, expiresAt } = parsed;
  const valid =
    v === VERSION &&
    isPurpose(purpose) &&
    typeof libraryId === "string" &&
    Array.isArray(ids) &&
    ids.every(isId) &&
    Array.isArray(books) &&
    books.every(isBook) &&
    (change === undefined || typeof change === "string") &&
    Number.isSafeInteger(expiresAt);
  if (!valid) return undefined;
  return {
    purpose,
    libraryId,
    ids,
    books: books.map(([id, lastModified]) => ({ id, lastModified })),
    ...(typeof change === "string" && { change }),
    expiresAt: Number(expiresAt),
  };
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
  expiresAt: number;
}

/** The signed token of a search Preview, valid for CONFIRMATION_TTL_MS from `now`. */
export function issueSearchConfirmation(
  _signer: ConfirmationSigner,
  _preview: Omit<SearchConfirmation, "expiresAt">,
  _now: number,
): IssuedConfirmation {
  throw new Error("not implemented");
}

/** What a token of either Selection shape holds, once its signature, shape, purpose and expiry check out. */
export function readSelectionConfirmation(
  _signer: ConfirmationSigner,
  _token: string,
  _expected: { purpose: ConfirmationPurpose; now: number },
): Result<Confirmation | SearchConfirmation, ConfirmationRefused> {
  throw new Error("not implemented");
}

/** One keyed digest of every (Book id, last_modified) pair, in id order. */
export function selectionDigest(_signer: ConfirmationSigner, _books: readonly PreviewedBook[]): string {
  throw new Error("not implemented");
}

/** Whether the search now finds another number of Books, or Books whose digest differs. */
export function searchChangedSincePreview(_confirmation: SearchConfirmation, _found: number, _digest: string): boolean {
  throw new Error("not implemented");
}
