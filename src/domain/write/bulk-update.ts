// One change to many Books (calibre_update_books, #243 to #246): the checks a call passes before
// anything is read, the plan they leave (the Selection, by ids or by a query, and the change: tag
// operations, a whole tag list or Fields set to one value, never one Book's own title, identifiers,
// series_index or Comments), and the canonical form of the change its Confirmation binds. Pure.
import type { ResolvedBookRef } from "../book/book-ref.js";
import { err, ok, type Result } from "../kernel/result.js";
import type { FieldEdits, InvalidInput } from "./book-update.js";
import {
  commaInTags,
  describeFieldRefusal,
  isFieldRefusal,
  normaliseFieldEdits,
  quoted,
  tidyTags,
  type FieldRefusal,
} from "./field-edit-rules.js";
import { sameItemName } from "./field-values.js";
import type { TagChange, TagRename } from "./tag-ops.js";

/** The cap of every Selection named by Book ids, calibre_remove_books too: a human reads it in one go (ADR-0035). */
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

/** Every parameter a change is made of, tags and the other Fields with them (#246). */
export const CHANGE_PARAMETERS = "add_tags, remove_tags, rename_tags, tags and other Fields";

/** What a call names, before any check. */
export interface BulkUpdateCall {
  ids?: readonly ResolvedBookRef[] | undefined;
  query?: string | undefined;
  addTags?: readonly string[] | undefined;
  removeTags?: readonly string[] | undefined;
  renameTags?: readonly TagRename[] | undefined;
  /** The Fields to set, `tags` (the whole list) among them, as calibre_update_book names them (#246). */
  fields?: FieldEdits | undefined;
}

/** The Books a call names: by id, each once, or by a Calibre search. */
export type SelectionPlan = { ids: ResolvedBookRef[] } | { query: string };

/** A call that passed the checks: its Selection and its change. */
export type BulkUpdatePlan = SelectionPlan & { change: BulkChange };

/** A search that found no Book: the next call is a search with calibre_find_books. */
export interface NoBookMatches {
  code: "book_not_found";
  query: string;
  /** The Search hints of the query (#464); absent when there are none. */
  hints?: string[];
}

/** A refusal that needs nothing but its reason to be acted on. */
type BareReason =
  | "selection_both"
  | "selection_none"
  | "no_change"
  | "empty_tag_in_rename"
  | "tags_with_tag_operations";

/** Why a call is refused before anything is read or written: its Selection, its tag operations or a Field edit (#278). */
export type BulkUpdateInvalid =
  | { code: "invalid_input"; reason: BareReason }
  | { code: "invalid_input"; reason: "too_many_books" | "too_many_matches"; count: number; max: number }
  | { code: "invalid_input"; reason: "tag_in_two_operations"; tags: string[] }
  /** Renames that change only the case of a tag: calibre_rename_category_item's work (ADR-0039). */
  | { code: "invalid_input"; reason: "case_only_rename"; renames: TagRename[] }
  /** Fields one Book holds alone (title, identifiers, series_index, Comments), by their wire names. */
  | { code: "invalid_input"; reason: "single_book_fields"; fields: string[] }
  | FieldRefusal;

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

/** Each tag the operations name, grouped by the one operation that names it: a rename to the same name names one. */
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

/**
 * The tag operations of the call, or its whole tag list (`replace`, already under the Field edit
 * rules), or why they cannot be applied as one change.
 */
function tagChangeOf(call: BulkUpdateCall, replace: string[] | undefined): Result<TagOperations, BulkUpdateInvalid> {
  const change = {
    renameTags: tidyRenames(call.renameTags),
    addTags: tidyTags(call.addTags),
    removeTags: tidyTags(call.removeTags),
    ...(replace !== undefined && { replaceTags: replace }),
  };
  const operations = tagsByOperation(change);
  // A whole list and a merge on it would give a result that depends on their order.
  if (change.replaceTags !== undefined && operations.length > 0) return invalid("tags_with_tag_operations");
  // The tag operations take the Field edit rules' tag rule: a comma would not split the tag.
  const commas = commaInTags(operations.flat());
  if (commas) return err(commas);
  // A rename to nothing would drop the tag: that is remove_tags, named as such.
  if (change.renameTags.some(({ from, to }) => from === "" || to === "")) return invalid("empty_tag_in_rename");
  // Calibre would rename the tag on every Book, outside the Selection too (ADR-0039).
  const caseOnly = change.renameTags.filter(({ from, to }) => from !== to && sameItemName(from, to));
  if (caseOnly.length > 0) return err({ code: "invalid_input", reason: "case_only_rename", renames: caseOnly });
  // Applied in one order, a tag named twice would depend on that order.
  const twice = tagsInTwoOperations(change);
  if (twice.length > 0) return err({ code: "invalid_input", reason: "tag_in_two_operations", tags: twice });
  return ok(change);
}

/** Fields one Book holds alone, by wire name and edit: one value for many Books would be wrong (#246). */
const SINGLE_BOOK_FIELDS = [
  ["title", "title"],
  ["series_index", "seriesIndex"],
  ["identifiers", "identifiers"],
  ["comments", "comments"],
] as const;

/** The Fields besides tags a call may set on many Books, in the order a diff lists them. */
const BULK_FIELDS = [
  "authors",
  "series",
  "rating",
  "publisher",
  "pubdate",
  "languages",
  "customFields",
] as const satisfies readonly (keyof BulkFieldEdits)[];

/** Whether `edits` sets this Field: an empty custom_fields names no column, so it sets none. */
const sets = (edits: FieldEdits, key: (typeof BULK_FIELDS)[number]): boolean =>
  key === "customFields" ? Object.keys(edits.customFields ?? {}).length > 0 : edits[key] !== undefined;

/** The Fields `edits` sets on many Books, each left-out one dropped; undefined when it sets none. */
function bulkFieldsOf(edits: FieldEdits): BulkFieldEdits | undefined {
  const set = BULK_FIELDS.filter((key) => sets(edits, key));
  if (set.length === 0) return undefined;
  const fields: BulkFieldEdits = {};
  for (const key of set) Object.assign(fields, { [key]: edits[key] });
  return fields;
}

/** Whether a change does anything: a tag operation, a whole tag list (even empty) or a Field. */
const changesAnything = (change: BulkChange): boolean =>
  tagsByOperation(change).length > 0 || change.replaceTags !== undefined || change.fields !== undefined;

/** The change of the call, its tags and its Fields, or why it cannot be applied as one change. */
function changeOf(call: BulkUpdateCall): Result<BulkChange, BulkUpdateInvalid> {
  const edits = call.fields ?? {};
  const single = SINGLE_BOOK_FIELDS.flatMap(([wire, edit]) => (edits[edit] === undefined ? [] : [wire]));
  if (single.length > 0) return err({ code: "invalid_input", reason: "single_book_fields", fields: single });
  // Before any read, so the Preview shows and the Confirmation signs the values to write (#278).
  const normalised = normaliseFieldEdits(edits);
  if (!normalised.ok) return normalised;
  const tags = tagChangeOf(call, normalised.value.tags);
  if (!tags.ok) return tags;
  const fields = bulkFieldsOf(normalised.value);
  const change: BulkChange = fields === undefined ? tags.value : { ...tags.value, fields };
  return changesAnything(change) ? ok(change) : invalid("no_change");
}

/** The plan of `call`, or why it is refused. */
export function planBulkUpdate(call: BulkUpdateCall): Result<BulkUpdatePlan, BulkUpdateInvalid> {
  const selection = selectionOf(call);
  if (!selection.ok) return selection;
  const change = changeOf(call);
  if (!change.ok) return change;
  return ok({ ...selection.value, change: change.value });
}

/** What the model reads for a refused call: the cause and the next call. */
export function describeBulkUpdateInvalid(error: BulkUpdateInvalid): string {
  // A Field refusal reads the same in calibre_update_book (#278).
  if (isFieldRefusal(error)) return describeFieldRefusal(error);
  switch (error.reason) {
    case "selection_both":
      return "The call names Books both by book_ids and by query. Name them one way: pass book_ids, or query alone.";
    case "selection_none":
      return "The call names no Books. Pass book_ids, as calibre_find_books gives them, or a Calibre query.";
    case "too_many_books":
      return `The call names ${error.count} book_ids, over the ${error.max} one call may change. Split them into calls of up to ${error.max} book_ids.`;
    case "too_many_matches":
      return `The query finds ${error.count} Books, over the ${error.max} one call may change. Narrow the query, or split it into calls of up to ${MAX_BOOK_IDS} book_ids from calibre_find_books pages. To rename one tag, series, publisher or custom column value on every Book that carries it, use calibre_rename_category_item: it has no such limit.`;
    case "no_change":
      return "The call changes nothing. Pass the tags to add in add_tags, the tags to drop in remove_tags, the tags to rename in rename_tags, or a Field to set, such as publisher or series.";
    case "empty_tag_in_rename":
      return "A rename in rename_tags has an empty from or to. Give each rename the tag to rename as its from and the new name as its to; to drop a tag, pass it in remove_tags.";
    case "tag_in_two_operations":
      return `These tags are named twice across ${TAG_OPERATIONS}: ${quoted(error.tags)}. Name each tag once.`;
    case "case_only_rename": {
      const renames = error.renames.map(({ from, to }) => `"${from}" to "${to}"`).join(", ");
      return `These renames in rename_tags change only the case: ${renames}. Calibre keeps one tag per name in any case, so that renames the tag on every Book. Use calibre_rename_category_item (field "tags") for it, and leave it out of rename_tags.`;
    }
    case "single_book_fields":
      return `These Fields belong to one Book, so one call does not set them on many: ${error.fields.join(", ")}. Set them Book by Book with calibre_update_book instead.`;
    case "tags_with_tag_operations":
      return `The call passes tags, which replaces each Book's whole tag list, together with ${TAG_OPERATIONS}, which change it. Pass tags alone to replace the lists, or the tag operations alone.`;
  }
}

/** What the model reads for a call refused before any write: its change, or a Field the Library cannot take (#246). */
export function describeBulkInvalid(error: BulkUpdateInvalid | (InvalidInput & { libraryId?: string })): string {
  if (error.reason === "unknown_custom_field") {
    const known = error.known.length > 0 ? error.known.join(", ") : "none";
    const library = error.libraryId === undefined ? "The Library" : `Library ${error.libraryId}`;
    return `${library} has no custom column ${error.unknown.join(", ")} that this tool can set (long-text columns are left out). Its custom columns: ${known}. Check the names with calibre_get_book.`;
  }
  // A call reaches set-fields only with a change, so the per-Book check never finds none.
  if (error.reason === "no_fields") return describeBulkUpdateInvalid({ code: "invalid_input", reason: "no_change" });
  return describeBulkUpdateInvalid(error);
}

const sorted = (tags: readonly string[]): string[] => [...tags].toSorted();

const byKey = ([a]: readonly [string, ...unknown[]], [b]: readonly [string, ...unknown[]]): number =>
  a < b ? -1 : Number(a > b);

/** A map with its keys in order, so two orders of the same keys give one text. */
const keysSorted = <T>(value: Readonly<Record<string, T>>): Record<string, T> =>
  Object.fromEntries(Object.entries(value).toSorted(byKey));

/** The change as one text, the same for the same tags, renames and Fields in any order. */
export function canonicalChange(change: BulkChange): string {
  const rename = sorted(change.renameTags.map(({ from, to }) => JSON.stringify([from, to])));
  const { replaceTags, fields } = change;
  return JSON.stringify({
    add: sorted(change.addTags),
    remove: sorted(change.removeTags),
    rename,
    // A whole tag list keeps its order: Calibre stores the tags as given.
    ...(replaceTags !== undefined && { tags: replaceTags }),
    ...(fields !== undefined && {
      fields: keysSorted({ ...fields, ...(fields.customFields && { customFields: keysSorted(fields.customFields) }) }),
    }),
  });
}

/** What the model reads for a search that found no Book. */
export function describeNoBookMatches(error: NoBookMatches & { libraryId: string }): string {
  const refusal = `The query "${error.query}" finds no Book in Library ${error.libraryId}. Try the search with calibre_find_books, then call again with a query that finds the Books.`;
  return [refusal, ...(error.hints ?? [])].join("\n");
}
