// The writes of a Saved search or a Virtual library (#499, #500): the run of an expression before it is
// stored, and whether a write is done, by its answer or by one read when none came (ADR-0027). A domain
// service, since use-cases never call each other (ADR-0019).
import { searchHintsOf, type SearchTermsSource } from "../book/search-hints-of.js";
import { sentExpression } from "../book/sent-expression.js";
import type { ContentServerError } from "../content-server/content-server-error.js";
import { err, ok, type Result } from "../kernel/result.js";
import type { NamedDefinition } from "../library/named-searches.js";
import type { DefinitionUnconfirmed } from "./definition-report.js";

/** A search that answers only how many Books it finds. */
export const COUNT_ONLY = { offset: 0, limit: 0 } as const;

/** What the run of an expression asks of the Content Server; the port has it. */
export interface ExpressionSource<E> extends SearchTermsSource {
  search(libraryId: string, query: string, page: typeof COUNT_ONLY): Promise<Result<{ total: number }, E>>;
}

/** An expression Calibre has run, with what a result says of it. */
export interface RanExpression {
  /** The form sent to Calibre, which is the one to store (ADR-0042). */
  query: string;
  /** The expression as the call gave it, when it was rewritten. */
  askedExpression?: string;
  bookCount: number;
  /** The Search hints of the expression (#464); absent when there are none. */
  hints?: string[];
}

/** Runs an expression as a call gave it: what a `save` does before it stores anything. */
export async function ranExpression<E>(
  server: ExpressionSource<E>,
  libraryId: string,
  expression: string,
): Promise<Result<RanExpression, E>> {
  const sent = sentExpression(expression);
  const found = await server.search(libraryId, sent.query, COUNT_ONLY);
  if (!found.ok) return found;
  const { total } = found.value;
  const hints = await searchHintsOf(server, { libraryId, query: expression, total });
  return ok({
    query: sent.query,
    ...(sent.rewritten && { askedExpression: expression }),
    bookCount: total,
    ...(hints.length > 0 && { hints }),
  });
}

/** One write's answer, how the list looks once it is done, and what an Unconfirmed write names. */
export interface SentChange<Action extends string> {
  answer: Result<void, ContentServerError>;
  /** Every definition of the written kind, read only when no answer came. */
  read: () => Promise<Result<NamedDefinition[], ContentServerError>>;
  isStored: (now: readonly NamedDefinition[]) => boolean;
  call: { action: Action; name: string };
}

/** Whether the write is done: by its answer, or by one read when none came, which is no retry (ADR-0027). */
export async function landed<Action extends string>({
  answer,
  read,
  isStored,
  call,
}: SentChange<Action>): Promise<
  Result<{ confirmedByReRead: boolean }, ContentServerError | DefinitionUnconfirmed<Action>>
> {
  if (answer.ok) return ok({ confirmedByReRead: false });
  if (answer.error.code !== "write_unconfirmed") return answer;
  const now = await read();
  return now.ok && isStored(now.value) ? ok({ confirmedByReRead: true }) : err({ ...answer.error, ...call });
}
