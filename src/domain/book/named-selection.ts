// The one way a call that only reads names its Books (GLOSSARY: Selection, #918): by book_ids or by a
// Search expression, never both. A bulk Write call has its own rule in write/bulk-update.ts, since it
// also refuses a call that names no Book. Pure.
import { givenText } from "../kernel/cursor.js";
import { err, ok, type Result } from "../kernel/result.js";

/** What a call gives to name its Books, in camelCase. */
export interface SelectionRequest {
  query?: string | undefined;
  bookIds?: readonly (number | string)[] | undefined;
}

/** How a call names its Books: by `refs`, empty when its list was; by `query`, never blank; or not at all. */
export type NamedSelection =
  | { by: "book_ids"; refs: readonly (number | string)[] }
  | { by: "query"; query: string }
  | { by: "nothing" };

/** The call names Books both by query and by book_ids. */
export interface SelectionBoth {
  code: "invalid_input";
  reason: "selection_both";
}

/** An empty book_ids with no query and no Cursor. */
export interface SelectionEmpty {
  code: "invalid_input";
  reason: "selection_empty";
}

/**
 * Refuses a run named only by an empty list: ids that name no Book, say from a search that found nothing,
 * must not run over every Book (#866). With a Cursor the list repeats nothing and the Cursor's run goes on.
 */
export function refuseEmptySelection(named: NamedSelection, cursor: string | undefined): Result<void, SelectionEmpty> {
  if (named.by !== "book_ids" || named.refs.length > 0 || cursor !== undefined) return ok(undefined);
  return err({ code: "invalid_input", reason: "selection_empty" });
}

/** The one way `request` names its Books, or the refusal of two. */
export function namedSelection(request: SelectionRequest): Result<NamedSelection, SelectionBoth> {
  const query = givenText(request.query);
  const refs = request.bookIds;
  if (query === undefined) return ok(refs === undefined ? { by: "nothing" } : { by: "book_ids", refs });
  // Both named: neither is dropped in silence (old #214). An empty list names no Book, so the query runs (#866).
  if (refs !== undefined && refs.length > 0) return err({ code: "invalid_input", reason: "selection_both" });
  return ok({ by: "query", query });
}
