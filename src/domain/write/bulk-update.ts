// One change to many Books (calibre_update_books, #243, #244): the checks a call passes before
// anything is read, the plan they leave (the Selection, by ids or by a query, and the tag
// operations), the canonical form of the change its Confirmation binds, and Calibre's exact tag
// search. Pure.
import { err, ok, type Result } from "../kernel/result.js";
import { confirmsCall, isSearchConfirmation, type Confirmation, type SearchConfirmation } from "./confirmation.js";
import { sameItemName } from "./field-values.js";
import type { TagRename } from "./tag-ops.js";

/** A Preview a human reads in one go, as calibre_remove_books (ADR-0035). */
export const MAX_BOOK_IDS = 50;

/** A search Selection's cap: its Confirmation is a digest, so it stays small (ADR-0035). */
export const MAX_QUERY_BOOKS = 500;

/** How many changing Books a search Preview lists one by one; the rest are counted. */
export const PREVIEW_BOOKS = 20;

/** The tag operations of one call, each tag once. */
export interface TagOperations {
  renameTags: TagRename[];
  addTags: string[];
  removeTags: string[];
}

/** What a call names, before any check. */
export interface BulkUpdateCall {
  ids?: readonly number[] | undefined;
  query?: string | undefined;
  addTags?: readonly string[] | undefined;
  removeTags?: readonly string[] | undefined;
  renameTags?: readonly TagRename[] | undefined;
}

/** The Books a call names: by id, each once, or by a Calibre search. */
export type SelectionPlan = { ids: number[] } | { query: string };

/** A call that passed the checks: its Selection and its change. */
export type BulkUpdatePlan = SelectionPlan & { change: TagOperations };

/** A search that found no Book: the next call is a search with calibre_find_books. */
export interface NoBookMatches {
  code: "book_not_found";
  query: string;
}

/** Why a call is refused before anything is read or written. */
export type BulkUpdateInvalid =
  | { code: "invalid_input"; reason: "selection_both" | "selection_none" | "no_change" | "empty_tag_in_rename" }
  | { code: "invalid_input"; reason: "too_many_books" | "too_many_matches"; count: number; max: number }
  | { code: "invalid_input"; reason: "tag_in_two_operations" | "comma_in_tag"; tags: string[] };

const tidyTags = (tags: readonly string[] | undefined): string[] => {
  const out: string[] = [];
  for (const raw of tags ?? []) {
    const tag = raw.trim();
    // Calibre strips a tag and drops an empty one, and keeps one tag per name in any case.
    if (tag !== "" && !out.some((seen) => sameItemName(seen, tag))) out.push(tag);
  }
  return out;
};

const invalid = (reason: "selection_both" | "selection_none" | "no_change") =>
  err({ code: "invalid_input", reason } as const);

/** Which Selection the call names, or why it names none it can use. */
function selectionOf(call: BulkUpdateCall): Result<SelectionPlan, BulkUpdateInvalid> {
  const ids = [...new Set(call.ids ?? [])];
  const query = call.query?.trim() ?? "";
  // Both named: neither is dropped in silence (old #214).
  if (ids.length > 0 && query !== "") return invalid("selection_both");
  // A search's cap is checked once it has run, against what it found (MAX_QUERY_BOOKS).
  if (query !== "") return ok({ query });
  if (ids.length === 0) return invalid("selection_none");
  if (ids.length > MAX_BOOK_IDS) {
    return err({ code: "invalid_input", reason: "too_many_books", count: ids.length, max: MAX_BOOK_IDS });
  }
  return ok({ ids });
}

/** The tag operations of the call, or why they cannot be applied as one change. */
function changeOf(call: BulkUpdateCall): Result<TagOperations, BulkUpdateInvalid> {
  const addTags = tidyTags(call.addTags);
  const removeTags = tidyTags(call.removeTags);
  // Calibre splits a tag on commas, so "a,b" would become two tags behind the caller's back.
  const commas = [...addTags, ...removeTags].filter((tag) => tag.includes(","));
  if (commas.length > 0) return err({ code: "invalid_input", reason: "comma_in_tag", tags: commas });
  const both = addTags.filter((tag) => removeTags.some((other) => sameItemName(tag, other)));
  if (both.length > 0) return err({ code: "invalid_input", reason: "tag_in_two_operations", tags: both });
  if (addTags.length === 0 && removeTags.length === 0) return invalid("no_change");
  return ok({ renameTags: [], addTags, removeTags });
}

/** The renames that change only the case of a tag: Calibre applies them to every Book (#245). */
export function caseOnlyRenames(_change: TagOperations): TagRename[] {
  throw new Error("not implemented");
}

/** The plan of `call`, or why it is refused. */
export function planBulkUpdate(call: BulkUpdateCall): Result<BulkUpdatePlan, BulkUpdateInvalid> {
  const selection = selectionOf(call);
  if (!selection.ok) return selection;
  const change = changeOf(call);
  if (!change.ok) return change;
  return ok({ ...selection.value, change: change.value });
}

const quoted = (tags: readonly string[]): string => tags.map((tag) => `"${tag}"`).join(", ");

/** What the model reads for a refused call: the cause and the next call. */
export function describeBulkUpdateInvalid(error: BulkUpdateInvalid): string {
  switch (error.reason) {
    case "selection_both":
      return "The call names Books both by book_ids and by query. Name them one way: pass book_ids, or query alone.";
    case "selection_none":
      return "The call names no Books. Pass book_ids, as calibre_find_books gives them, or a Calibre query.";
    case "too_many_books":
      return `The call names ${error.count} book_ids, over the ${error.max} one call may change. Split them into calls of up to ${error.max} book_ids.`;
    case "too_many_matches":
      return `The query finds ${error.count} Books, over the ${error.max} one call may change. Narrow the query, or split it into calls of up to ${MAX_BOOK_IDS} book_ids from calibre_find_books pages.`;
    case "no_change":
      return "The call changes nothing. Pass the tags to add in add_tags or the tags to drop in remove_tags.";
    case "comma_in_tag":
      return `Calibre splits a tag on commas, so these would become several tags: ${quoted(error.tags)}. Pass each tag as its own entry.`;
    case "empty_tag_in_rename":
      throw new Error("not implemented");
    case "tag_in_two_operations":
      return `These tags are in both add_tags and remove_tags: ${quoted(error.tags)}. Keep each tag in one of them.`;
  }
}

const sorted = (tags: readonly string[]): string[] => [...tags].toSorted();

/** The change as one text, the same for the same tags in any order. */
export function canonicalChange(change: TagOperations): string {
  return JSON.stringify({ add: sorted(change.addTags), remove: sorted(change.removeTags) });
}

/** Calibre's exact, case-insensitive search for Books carrying `tag`. */
export function exactTagQuery(tag: string): string {
  return `tags:"=${tag.replaceAll("\\", String.raw`\\`).replaceAll('"', String.raw`\"`)}"`;
}

/** Whether a Confirmation was issued for this call's Selection (its shape, ids or query) and change. */
export function confirmsPlan(
  confirmation: Confirmation | SearchConfirmation,
  plan: SelectionPlan,
  change: string,
): boolean {
  if (!isSearchConfirmation(confirmation)) return "ids" in plan && confirmsCall(confirmation, plan.ids, change);
  return "query" in plan && confirmation.query === plan.query && confirmation.change === change;
}

/** What the model reads for a search that found no Book. */
export function describeNoBookMatches(error: NoBookMatches & { libraryId: string }): string {
  return `The query "${error.query}" finds no Book in Library ${error.libraryId}. Try the search with calibre_find_books, then call again with a query that finds the Books.`;
}
