// The Confirmation of a Preview (GLOSSARY, ADR-0003 point 2): a token that carries what the Preview
// showed (its Library, the ids asked for, each Book's last_modified) with an expiry, signed through
// the Signer port because it comes back from the client. Pure: the use-case passes in the Signer.
import type { Result } from "../kernel/result.js";

/** What the Confirmation needs of the Signer port (src/app/ports/runtime.ts); domain/ cannot import a port. */
export interface ConfirmationSigner {
  sign(payload: string): string;
  verify(payload: string, signature: string): boolean;
}

/** Which Write call a Confirmation is for, so one call's Confirmation never applies another's change. */
export type ConfirmationPurpose = "remove_books";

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
  /** Milliseconds since the epoch from which the Confirmation is refused. */
  expiresAt: number;
}

/** How long a Preview can wait for its Confirmation: a human reads it, so minutes, not seconds. */
export const CONFIRMATION_TTL_MS = 10 * 60_000;

/** Why a Confirmation does not apply; the model's next step is the same for each: a new Preview. */
export type ConfirmationRefused =
  | { code: "confirmation_invalid"; reason: "unreadable" | "expired" | "other_call" }
  | { code: "confirmation_invalid"; reason: "books_changed"; changed: number[]; gone: number[] };

/** The signed token of `preview`, valid for CONFIRMATION_TTL_MS from `now`. */
export function issueConfirmation(
  signer: ConfirmationSigner,
  preview: Omit<Confirmation, "expiresAt">,
  now: number,
): { token: string; expiresAt: number } {
  throw new Error(`not implemented: issueConfirmation ${String(signer)} ${String(preview)} ${now}`);
}

/** What a token's Preview showed, once its signature, shape, purpose and expiry check out. */
export function readConfirmation(
  signer: ConfirmationSigner,
  token: string,
  expected: { purpose: ConfirmationPurpose; now: number },
): Result<Confirmation, ConfirmationRefused> {
  throw new Error(`not implemented: readConfirmation ${String(signer)} ${token} ${String(expected)}`);
}

/** Whether a call asks for exactly the ids its Confirmation's Preview was for, in any order. */
export function confirmsCall(confirmation: Confirmation, ids: readonly number[]): boolean {
  throw new Error(`not implemented: confirmsCall ${String(confirmation)} ${String(ids)}`);
}

/** The Previewed Books whose last_modified moved since the Preview, and those no longer there. */
export function changesSincePreview(
  confirmation: Confirmation,
  current: readonly PreviewedBook[],
): { changed: number[]; gone: number[] } {
  throw new Error(`not implemented: changesSincePreview ${String(confirmation)} ${String(current)}`);
}
