// One change to many Books (calibre_update_books, #243, #244, #245): the checks a call passes
// before anything is read, the plan they leave (the Selection, by ids or by a query, and the tag
// operations: add, remove, rename), the canonical form of the change its Confirmation binds, and
// Calibre's exact tag search. Pure.
import { err, ok, type Result } from "../kernel/result.js";
import { confirmsCall, isSearchConfirmation, type Confirmation, type SearchConfirmation } from "./confirmation.js";
import type { FieldEdits, InvalidInput } from "./book-update.js";
import { sameItemName } from "./field-values.js";
import type { TagChange, TagRename } from "./tag-ops.js";

/** A Preview a human reads in one go, as calibre_remove_books (ADR-0035). */
export const MAX_BOOK_IDS = 50;

/** A search Selection's cap: its Confirmation is a digest, so it stays small (ADR-0035). */
export const MAX_QUERY_BOOKS = 500;

/** How many changing Books a search Preview lists one by one; the rest are counted. */
export const PREVIEW_BOOKS = 20;

/** The tag operations of one call, each tag once. */
export type TagOperations = TagChange;

/** The Fields besides tags one call may set on many Books, under calibre_update_book's rules (#246). */
export type BulkFieldEdits = Pick<
  FieldEdits,
  "authors" | "series" | "rating" | "publisher" | "pubdate" | "languages" | "customFields"
>;

/** One call's change: its tag operations or its whole tag list, and the Fields it sets (#246). */
export interface BulkChange extends TagOperations {
  /** Absent when the call sets no Field besides tags. */
  fields?: BulkFieldEdits | undefined;
}

/** The parameters a change is made of, as the texts name them together. */
export const TAG_OPERATIONS = "add_tags, remove_tags and rename_tags";

/** What a call names, before any check. */
export interface BulkUpdateCall {
  ids?: readonly number[] | undefined;
  query?: string | undefined;
  addTags?: readonly string[] | undefined;
  removeTags?: readonly string[] | undefined;
  renameTags?: readonly TagRename[] | undefined;
  /** The Fields to set, `tags` (the whole list) among them, as calibre_update_book names them (#246). */
  fields?: FieldEdits | undefined;
}

/** The Books a call names: by id, each once, or by a Calibre search. */
export type SelectionPlan = { ids: number[] } | { query: string };

/** A call that passed the checks: its Selection and its change. */
export type BulkUpdatePlan = SelectionPlan & { change: BulkChange };

/** A search that found no Book: the next call is a search with calibre_find_books. */
export interface NoBookMatches {
  code: "book_not_found";
  query: string;
}

/** A refusal that needs nothing but its reason to be acted on. */
type BareReason =
  | "selection_both"
  | "selection_none"
  | "no_change"
  | "empty_tag_in_rename"
  | "tags_with_tag_operations";

/** Why a call is refused before anything is read or written. */
export type BulkUpdateInvalid =
  | { code: "invalid_input"; reason: BareReason }
  | { code: "invalid_input"; reason: "too_many_books" | "too_many_matches"; count: number; max: number }
  | { code: "invalid_input"; reason: "tag_in_two_operations" | "comma_in_tag"; tags: string[] }
  /** Fields one Book holds alone (title, identifiers, series_index), by their wire names. */
  | { code: "invalid_input"; reason: "single_book_fields"; fields: string[] };

const tidyTags = (tags: readonly string[] | undefined): string[] => {
  const out: string[] = [];
  for (const raw of tags ?? []) {
    const tag = raw.trim();
    // Calibre strips a tag and drops an empty one, and keeps one tag per name in any case.
    if (tag !== "" && !out.some((seen) => sameItemName(seen, tag))) out.push(tag);
  }
  return out;
};

const invalid = (reason: BareReason) => err({ code: "invalid_input", reason } as const);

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

const tidyRenames = (renames: readonly TagRename[] | undefined): TagRename[] =>
  (renames ?? []).map(({ from, to }) => ({ from: from.trim(), to: to.trim() }));

/** Each tag the operations name, grouped by the one operation that names it: a rename of case names one. */
const tagsByOperation = ({ renameTags, addTags, removeTags }: TagOperations): string[][] => [
  ...renameTags.map(({ from, to }) => (sameItemName(from, to) ? [from] : [from, to])),
  ...addTags.map((tag) => [tag]),
  ...removeTags.map((tag) => [tag]),
];

/** The tags two operations name, each once, in the spelling first named. */
function tagsInTwoOperations(change: TagOperations): string[] {
  const seen: string[] = [];
  const twice: string[] = [];
  for (const tag of tagsByOperation(change).flat()) {
    const first = seen.find((other) => sameItemName(other, tag));
    if (first === undefined) seen.push(tag);
    else if (!twice.some((other) => sameItemName(other, tag))) twice.push(first);
  }
  return twice;
}

/** The tag operations of the call, or why they cannot be applied as one change. */
function changeOf(call: BulkUpdateCall): Result<TagOperations, BulkUpdateInvalid> {
  const change = {
    renameTags: tidyRenames(call.renameTags),
    addTags: tidyTags(call.addTags),
    removeTags: tidyTags(call.removeTags),
  };
  const named = tagsByOperation(change).flat();
  // Calibre splits a tag on commas, so "a,b" would become two tags behind the caller's back.
  const commas = named.filter((tag) => tag.includes(","));
  if (commas.length > 0) return err({ code: "invalid_input", reason: "comma_in_tag", tags: commas });
  // A rename to nothing would drop the tag: that is remove_tags, named as such.
  if (change.renameTags.some(({ from, to }) => from === "" || to === "")) return invalid("empty_tag_in_rename");
  // Applied in one order, a tag named twice would depend on that order.
  const twice = tagsInTwoOperations(change);
  if (twice.length > 0) return err({ code: "invalid_input", reason: "tag_in_two_operations", tags: twice });
  if (named.length === 0) return invalid("no_change");
  return ok(change);
}

/** The renames that change only the case of a tag: Calibre applies them to every Book (#245). */
export const caseOnlyRenames = (change: TagOperations): TagRename[] =>
  change.renameTags.filter(({ from, to }) => from !== to && sameItemName(from, to));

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
      return "The call changes nothing. Pass the tags to add in add_tags, the tags to drop in remove_tags or the tags to rename in rename_tags.";
    case "comma_in_tag":
      return `Calibre splits a tag on commas, so these would become several tags: ${quoted(error.tags)}. Pass each tag as its own entry.`;
    case "empty_tag_in_rename":
      return "A rename in rename_tags has an empty from or to. Give each rename the tag to rename as its from and the new name as its to; to drop a tag, pass it in remove_tags.";
    case "tag_in_two_operations":
      return `These tags are named twice across ${TAG_OPERATIONS}: ${quoted(error.tags)}. Name each tag once.`;
    case "single_book_fields":
    case "tags_with_tag_operations":
      throw new Error(`not implemented: ${error.reason}`);
  }
}

/** What the model reads for a call refused before any write: its change, or a Field the Library cannot take (#246). */
export function describeBulkInvalid(error: BulkUpdateInvalid | (InvalidInput & { libraryId?: string })): string {
  if (error.reason === "unknown_custom_field") throw new Error("not implemented: unknown_custom_field");
  // A call reaches set-fields only with a change, so the per-Book check never finds none.
  if (error.reason === "no_fields") return describeBulkUpdateInvalid({ code: "invalid_input", reason: "no_change" });
  return describeBulkUpdateInvalid(error);
}

const sorted = (tags: readonly string[]): string[] => [...tags].toSorted();

/** The change as one text, the same for the same tags and renames in any order. */
export function canonicalChange(change: BulkChange): string {
  const rename = sorted(change.renameTags.map(({ from, to }) => JSON.stringify([from, to])));
  return JSON.stringify({ add: sorted(change.addTags), remove: sorted(change.removeTags), rename });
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
