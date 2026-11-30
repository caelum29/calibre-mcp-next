// One change to many Books (calibre_update_books, #243): the checks a call passes before anything
// is read, the plan they leave (the Selection's ids and the tag operations), the canonical form of
// the change its Confirmation binds, and Calibre's exact tag search. Pure.
import { err, ok, type Result } from "../kernel/result.js";
import { sameItemName } from "./field-values.js";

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

const invalid = (reason: "selection_both" | "selection_none" | "query_unsupported" | "no_change") =>
  err({ code: "invalid_input", reason } as const);

/** Which Selection the call names, or why it names none it can use. */
function selectionOf(call: BulkUpdateCall): Result<number[], BulkUpdateInvalid> {
  const ids = [...new Set(call.ids ?? [])];
  const byQuery = call.query !== undefined && call.query.trim() !== "";
  if (ids.length > 0 && byQuery) return invalid("selection_both");
  // The search Selection is Write 5c (#244); until then a query alone is refused, never ignored.
  if (byQuery) return invalid("query_unsupported");
  if (ids.length === 0) return invalid("selection_none");
  if (ids.length > MAX_BOOK_IDS) {
    return err({ code: "invalid_input", reason: "too_many_books", count: ids.length, max: MAX_BOOK_IDS });
  }
  return ok(ids);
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
  return ok({ addTags, removeTags });
}

/** The plan of `call`, or why it is refused. */
export function planBulkUpdate(call: BulkUpdateCall): Result<BulkUpdatePlan, BulkUpdateInvalid> {
  const ids = selectionOf(call);
  if (!ids.ok) return ids;
  const change = changeOf(call);
  if (!change.ok) return change;
  return ok({ ids: ids.value, change: change.value });
}

const quoted = (tags: readonly string[]): string => tags.map((tag) => `"${tag}"`).join(", ");

/** What the model reads for a refused call: the cause and the next call. */
export function describeBulkUpdateInvalid(error: BulkUpdateInvalid): string {
  switch (error.reason) {
    case "selection_both":
      return "The call names Books both by book_ids and by query. Name them one way: pass book_ids, or query alone.";
    case "selection_none":
      return "The call names no Books. Pass book_ids, as calibre_find_books gives them.";
    case "query_unsupported":
      return "A query cannot name the Books yet. Find them with calibre_find_books and pass their book_ids.";
    case "too_many_books":
      return `The call names ${error.count} book_ids, over the ${error.max} one call may change. Split them into calls of up to ${error.max} book_ids.`;
    case "too_many_matches":
      throw new Error("not implemented");
    case "no_change":
      return "The call changes nothing. Pass the tags to add in add_tags or the tags to drop in remove_tags.";
    case "comma_in_tag":
      return `Calibre splits a tag on commas, so these would become several tags: ${quoted(error.tags)}. Pass each tag as its own entry.`;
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
