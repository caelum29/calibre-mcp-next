// The route of a confirmed write that names its Books by book id or uuid (#476): a uuid is looked up in the
// call's Library before the Preview, the Confirmation and the write, which all name Books by numeric id
// (ADR-0003). A domain service, as the route it runs (confirmation-route.ts).
import { bookIdsOf, numericBookRef, type NamedBookId } from "../book/book-ref.js";
import { err, ok, type Result } from "../kernel/result.js";
import { inLibrary } from "../library/in-library.js";
import { readBinding, type ConfirmationPurpose } from "./confirmation.js";
import {
  libraryOfCall,
  runConfirmationRoute,
  type ConfirmationSteps,
  type ConfirmedRequest,
  type Refusal,
  type RouteCalls,
  type RouteError,
} from "./confirmation-route.js";
import type { NoBookFound } from "./removal.js";
import { missingFrom } from "./report-lines.js";

/** What the route asks of its use-case besides {@link RouteCalls}; `Id` is `number` when every ref must name a Book. */
export interface BooksRouteCalls<Refused extends Refusal, Failure, Id extends NamedBookId> extends RouteCalls<Refused> {
  /** What each ref names in the Library, position by position. */
  bookIds: (libraryId: string, refs: readonly (number | string)[]) => Promise<Result<Id[], Failure>>;
}

/** One call of a confirmed write, its Books as the call names them. */
export interface BooksRequest<P extends ConfirmationPurpose> extends Omit<ConfirmedRequest<P>, "call"> {
  refs: readonly (number | string)[];
}

/** The call once its Books are known: the digest of its arguments, and its steps over those Books. */
export interface BooksCall<P extends ConfirmationPurpose, Report, Failure> {
  call: string;
  steps: ConfirmationSteps<P, Report, Failure>;
}

/** Runs the step `request` is at; `callOf` gets the ids its refs name, in the order given, repeats included. */
export async function runBooksRoute<
  P extends ConfirmationPurpose,
  Report,
  Failure extends object,
  Refused extends Refusal,
  Invalid,
  Id extends NamedBookId,
>(
  calls: BooksRouteCalls<Refused, Failure, Id>,
  { refs, ...request }: BooksRequest<P>,
  callOf: (ids: (Id | number)[]) => Result<BooksCall<P, Report, Failure>, Invalid>,
): Promise<Result<Report, Invalid | RouteError<Refused, Failure>>> {
  const run = async (resolve: RouteCalls<Refused>["resolve"], ids: (Id | number)[]) => {
    const named = callOf(ids);
    if (!named.ok) return named;
    const { call, steps } = named.value;
    return runConfirmationRoute({ ...calls, resolve }, { ...request, call }, steps);
  };
  const numbers = refs.flatMap((ref) => numericBookRef(ref) ?? []);
  // Numbers need no Library, so a refused call or another call's Confirmation costs no request.
  if (numbers.length === refs.length) return run(calls.resolve, numbers);
  const { purpose, library: requested, confirmation } = request;
  // Without the digest, which needs the numeric ids: the route below checks it.
  const read = confirmation
    ? readBinding(calls.signer, confirmation.token, { purpose, now: calls.now() })
    : ok(undefined);
  if (!read.ok) return read;
  const library = await libraryOfCall(calls.resolve, requested, read.value);
  if (!library.ok) return library;
  const ids = await calls.bookIds(library.value, refs);
  if (!ids.ok) return inLibrary(library.value, ids);
  // The Library is settled, so the route does not ask the Content Server for it again.
  return run(() => Promise.resolve(library), ids.value);
}

/**
 * The ids a call names when it needs every one of them, as a Book merge does, or book_not_found naming each
 * ref with no Book; `read` gives the Books that exist.
 */
export async function everyBookId<Failure>(
  named: Result<NamedBookId[], Failure>,
  read: (ids: number[]) => Promise<Result<{ id: number }[], Failure>>,
): Promise<Result<number[], Failure | NoBookFound>> {
  if (!named.ok) return named;
  const ids = bookIdsOf(named.value);
  if (ids.length === named.value.length) return ok(ids);
  // Read only to name a missing number beside the uuid: one error names every ref to correct.
  const found = await read(ids);
  return found.ok ? err({ code: "book_not_found", ids: missingFrom(named.value, found.value) }) : found;
}
