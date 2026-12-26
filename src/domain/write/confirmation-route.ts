// The route every confirmed write takes (ADR-0003): no Confirmation makes a Preview; a Confirmation is
// read for this call, its Library resolved, and the human's answer followed. A use-case gives only what
// differs. A domain service over the calls it is given, since use-cases never call each other (ADR-0019).
import type { Result } from "../kernel/result.js";
import type { InLibrary } from "../library/in-library.js";
import type { BoundToOtherLibrary, LibraryRequest } from "../library/library-choice.js";
import type {
  BindingFor,
  ConfirmationPurpose,
  ConfirmationRefused,
  ConfirmationSigner,
  PreviewShown,
} from "./confirmation.js";

/** The human's answer to a Preview: its Confirmation token and whether they said yes. */
export interface ConfirmationAnswer {
  token: string;
  accepted: boolean;
}

/** What the route asks of its use-case, as domain/ cannot import a port. */
export interface RouteCalls<Refused> {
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
  /** The human said yes. Whether the Books are still the Preview's is for this step to check. */
  confirm: (scope: RouteScope<P>, binding: BindingFor<P>) => Promise<Result<Report, Failure>>;
}

/** Every way the route can fail; after the Library is resolved, a failure names it (#138). */
export type RouteError<Refused, Failure> = Refused | ConfirmationRefused | InLibrary<Failure>;

/** Runs the step `request` is at: its Preview, the human's no, or the write their yes applies. */
export function runConfirmationRoute<P extends ConfirmationPurpose, Report, Failure extends object, Refused>(
  _calls: RouteCalls<Refused>,
  _request: ConfirmedRequest<P>,
  _steps: ConfirmationSteps<P, Report, Failure>,
): Promise<Result<Report, RouteError<Refused, Failure>>> {
  throw new Error("not implemented");
}
