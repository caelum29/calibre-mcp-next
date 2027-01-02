// The one way a call names the Books it works on (GLOSSARY: Selection, #918): by book_ids or by a
// Search expression, never both. Pure.
import type { Result } from "../kernel/result.js";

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

/** The one way `request` names its Books, or the refusal of two. */
export function namedSelection(_request: SelectionRequest): Result<NamedSelection, SelectionBoth> {
  throw new Error("not implemented");
}
