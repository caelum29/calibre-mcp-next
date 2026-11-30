// One change to many Books (calibre_update_books, #243): the checks a call passes before anything
// is read, the plan they leave (the Selection's ids and the tag operations), the canonical form of
// the change its Confirmation binds, and Calibre's exact tag search. Pure.
import type { Result } from "../kernel/result.js";

/** A Preview a human reads in one go, as calibre_remove_books (ADR-0035). */
export const MAX_BOOK_IDS = 50;

/** The tag operations of one call, each tag once. */
export interface TagOperations {
  addTags: string[];
  removeTags: string[];
}

/** What a call names, before any check. */
export interface BulkUpdateCall {
  ids?: readonly number[] | undefined;
  query?: string | undefined;
  addTags?: readonly string[] | undefined;
  removeTags?: readonly string[] | undefined;
}

/** A call that passed the checks: the Books by id, each once, and its change. */
export interface BulkUpdatePlan {
  ids: number[];
  change: TagOperations;
}

/** Why a call is refused before anything is read or written. */
export type BulkUpdateInvalid =
  | { code: "invalid_input"; reason: "selection_both" | "selection_none" | "query_unsupported" | "no_change" }
  | { code: "invalid_input"; reason: "too_many_books"; count: number; max: number }
  | { code: "invalid_input"; reason: "tag_in_two_operations" | "comma_in_tag"; tags: string[] };

/** The plan of `call`, or why it is refused. */
export function planBulkUpdate(call: BulkUpdateCall): Result<BulkUpdatePlan, BulkUpdateInvalid> {
  throw new Error(`not implemented: planBulkUpdate ${String(call.ids)}`);
}

/** What the model reads for a refused call: the cause and the next call. */
export function describeBulkUpdateInvalid(error: BulkUpdateInvalid): string {
  throw new Error(`not implemented: describeBulkUpdateInvalid ${error.reason}`);
}

/** The change as one text, the same for the same tags in any order. */
export function canonicalChange(change: TagOperations): string {
  throw new Error(`not implemented: canonicalChange ${change.addTags.length}`);
}

/** Calibre's exact, case-insensitive search for Books carrying `tag`. */
export function exactTagQuery(tag: string): string {
  throw new Error(`not implemented: exactTagQuery ${tag}`);
}
