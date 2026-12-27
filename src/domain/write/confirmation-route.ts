// The route of a confirmed write (ADR-0003): its Preview, or a Confirmation read, its Library resolved and
// the human's answer followed. A domain service, since use-cases never call each other (ADR-0019). A Folder
// import has its own (add-confirmation.ts): its Confirmation is optional and renewed in the Cursor on every page.
import { err, ok, type Result } from "../kernel/result.js";
import { inLibrary, type InLibrary } from "../library/in-library.js";
import type { BoundToOtherLibrary, LibraryRequest } from "../library/library-choice.js";
import {
  issueBinding,
  OTHER_CALL,
  readBinding,
  type BindingFor,
  type ConfirmationPurpose,
  type ConfirmationRefused,
  type ConfirmationSigner,
  type PreviewShown,
} from "./confirmation.js";

/** The human's answer to a Preview: its Confirmation token and whether they said yes. */
export interface ConfirmationAnswer {
  token: string;
  accepted: boolean;
}

/** Any failure to resolve a Library: the route reads only its code. */
export interface Refusal {
  code: string;
}

/** What the route asks of its use-case, as domain/ cannot import a port. */
export interface RouteCalls<Refused extends Refusal> {
  signer: ConfirmationSigner;
  /** Milliseconds since the epoch. */
  now: () => number;
  /** The Library ID a write means (ADR-0026). */
  resolve: (request: LibraryRequest) => Promise<Result<string, Refused | BoundToOtherLibrary>>;
}

/** One call of a confirmed write. */
export interface ConfirmedRequest<P extends ConfirmationPurpose> {
  purpose: P;
  /** The digest of the call's arguments: a Confirmation of another call is refused. */
  call: string;
  /** Library ID or display name; omitted = the only Library, or the Confirmation's (ADR-0026). */
  library?: string | undefined;
  /** Absent = make a Preview. */
  confirmation?: ConfirmationAnswer | undefined;
}

/** The Confirmation as a Preview reports it. */
export interface PreviewConfirmation {
  confirmation: string;
  /** ISO time from which the Confirmation is refused. */
  expiresAt: string;
}

/** What a step works in: the resolved Library, and the issue of a Confirmation of this call only. */
export interface RouteScope<P extends ConfirmationPurpose> {
  libraryId: string;
  issue: (shown: PreviewShown<P>) => PreviewConfirmation;
}

/** What differs between the confirmed writes. */
export interface ConfirmationSteps<P extends ConfirmationPurpose, Report, Failure> {
  preview: (scope: RouteScope<P>) => Promise<Result<Report, Failure>>;
  /** The human said no: nothing is read or written. */
  declined: (libraryId: string, binding: BindingFor<P>) => Report;
  /** The human said yes. Whether what the Preview showed still holds is for this step to check. */
  confirm: (scope: RouteScope<P>, binding: BindingFor<P>) => Promise<Result<Report, Failure>>;
}

/** Every way the route can fail; after the Library is resolved, a failure names it (#138). */
export type RouteError<Refused, Failure> = Refused | ConfirmationRefused | InLibrary<Failure>;

const isBoundElsewhere = (error: Refusal): error is BoundToOtherLibrary => error.code === "bound_to_other_library";

/** The Library a call means: the one it names, else its Confirmation's or the only one. */
export async function libraryOfCall<Refused extends Refusal>(
  resolve: RouteCalls<Refused>["resolve"],
  requested: string | undefined,
  binding: { libraryId: string } | undefined,
): Promise<Result<string, Refused | ConfirmationRefused>> {
  // The Confirmation names its Library, so the confirming call counts as naming it (ADR-0026).
  const bound = binding && { boundLibraryId: binding.libraryId };
  const library = await resolve({ requested, ...bound, purpose: "write" });
  return library.ok ? library : err(isBoundElsewhere(library.error) ? OTHER_CALL : library.error);
}

/** Runs the step `request` is at: its Preview, the human's no, or the write their yes applies. */
export async function runConfirmationRoute<
  P extends ConfirmationPurpose,
  Report,
  Failure extends object,
  Refused extends Refusal,
>(
  { signer, now, resolve }: RouteCalls<Refused>,
  { purpose, call, library: requested, confirmation }: ConfirmedRequest<P>,
  steps: ConfirmationSteps<P, Report, Failure>,
): Promise<Result<Report, RouteError<Refused, Failure>>> {
  const read = confirmation ? readBinding(signer, confirmation.token, { purpose, call, now: now() }) : ok(undefined);
  if (!read.ok) return read;
  const binding = read.value;
  const library = await libraryOfCall(resolve, requested, binding);
  if (!library.ok) return library;
  const libraryId = library.value;
  const issue = (shown: PreviewShown<P>): PreviewConfirmation => {
    // The route's own claims come last, so nothing a Preview shows can issue a token for another call.
    const issued = issueBinding(signer, { ...shown, purpose, libraryId, call }, now());
    return { confirmation: issued.token, expiresAt: new Date(issued.expiresAt).toISOString() };
  };
  const scope = { libraryId, issue };
  if (!binding) return inLibrary(libraryId, await steps.preview(scope));
  if (!confirmation?.accepted) return ok(steps.declined(libraryId, binding));
  return inLibrary(libraryId, await steps.confirm(scope, binding));
}
