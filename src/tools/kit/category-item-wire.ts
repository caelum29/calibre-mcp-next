// What calibre_rename_category_item and calibre_remove_category_item share (#240, ADR-0037): the
// parameters both take, the output fields both give, and one report or failure as a tool result, under
// its wire names (ADR-0008). Titles and authors are fenced (#117).
import { z } from "zod";
import type { ChangeCategoryItemError } from "../../app/change-category-item.js";
import type { NonceSource } from "../../app/ports/runtime.js";
import { describeSharedError } from "../../domain/diagnosis/shared-error.js";
import type { JsonObject } from "../../domain/kernel/json.js";
import type { Result } from "../../domain/kernel/result.js";
import type { AuthorRename } from "../../domain/write/author-rename.js";
import type { ItemAction } from "../../domain/write/category-item-change.js";
import {
  writtenQueryOf,
  type ItemChangePreview,
  type ItemChangeReport,
} from "../../domain/write/category-item-report.js";
import {
  describeItemInvalid,
  describeItemNotFound,
  describeItemUnconfirmed,
  describeTooOldForItems,
  formatItemApplied,
  formatItemDeclined,
  formatItemNothingToChange,
  formatItemPreview,
  ITEM_CALLS,
} from "../../domain/write/category-item-text.js";
import { describeConfirmationRefused } from "../../domain/write/confirmation-text.js";
import { fencedToolOk, type WrapBookText } from "./fenced-result.js";
import { failedLibraryId, toolError, type OutcomeFacts } from "./result.js";
import type { ToolResult } from "./types.js";

/** The parameters both tools take. */
export const itemParams = {
  field: z
    .string()
    .describe(
      "Calibre's lookup name of the field: tags, series, publisher, authors (rename only), or a text or series custom column such as #genre.",
    ),
  item: z.string().describe("The item's current name, in any case (Science fiction)."),
  query: z
    .string()
    .optional()
    .describe("Only change the Books this Calibre search finds (authors:wells). Omit for every Book that carries it."),
  library_id: z
    .string()
    .optional()
    .describe(
      "Library ID (or display name) from calibre_list_libraries. Required when the Content Server serves more than one Library.",
    ),
  confirmation: z
    .string()
    .optional()
    .describe(
      "Only when the Preview asked for it: the confirmation it gave, passed after the user said yes. Clients that ask the user themselves never need it.",
    ),
};

/** The output fields both tools give; each tool adds its outcomes and its own fields. */
export const itemOutput = {
  library_id: z.string(),
  field: z.string(),
  item: z.string(),
  query: z.string().nullable(),
  book_count: z.number(),
  other_book_count: z.number().nullable(),
  books: z.array(z.object({ book_id: z.number(), title: z.string(), authors: z.string(), link: z.string() })),
  changed_since_preview: z.boolean(),
  // A Preview's query's Search hints (#639); absent when there are none.
  hints: z.array(z.string()).optional(),
  confirmation: z.string().nullable(),
  expires_at: z.string().nullable(),
  confirmed_by_reread: z.boolean(),
};

/** What every report has besides its own fields, at its value when the report has nothing to say of it. */
const NOTHING = {
  query: null,
  book_count: 0,
  other_book_count: null,
  books: [],
  changed_since_preview: false,
  confirmation: null,
  expires_at: null,
  confirmed_by_reread: false,
};

/** The fields one action adds: a rename's new name and merge, or a remove's Books. */
const actionWire = (
  action: ItemAction,
  fields: { newName?: string | undefined; mergesInto?: number | undefined; bookIds?: number[] },
): JsonObject =>
  action === "rename"
    ? { new_name: fields.newName ?? "", merges_into_book_count: fields.mergesInto ?? null, author_rename: null }
    : { book_ids: fields.bookIds ?? [] };

/** What an author rename does beyond a tag rename (#276), under its wire names; null for any other Field. */
const authorWire = (rename: AuthorRename | undefined, wrap: WrapBookText): JsonObject | null =>
  rename === undefined
    ? null
    : {
        moved_book_count: rename.movedBookCount,
        first_moved_book_id: rename.firstMovedId ?? null,
        own_sort: rename.ownSort,
        reordered_books: rename.reordered.map(({ id, authors }) => ({
          book_id: id,
          authors: wrap(authors.join(", ")),
        })),
        reordered_book_count: rename.reorderedCount,
      };

/** The report under its wire names. */
function wireOf(report: ItemChangeReport, wrap: WrapBookText): JsonObject {
  if (report.outcome === "declined") {
    const { action, field, item, query = null } = report.plan;
    return {
      ...NOTHING,
      outcome: "declined",
      library_id: report.libraryId,
      field,
      item,
      query,
      ...actionWire(action, report.plan),
    };
  }
  const { action, libraryId, field, item } = report.change;
  const query = writtenQueryOf(report.change) ?? null;
  const base = { ...NOTHING, outcome: report.outcome, library_id: libraryId, field, item, query };
  switch (report.outcome) {
    case "nothing_to_change":
      return { ...base, ...actionWire(action, report.change) };
    case "preview":
      return {
        ...base,
        ...actionWire(action, report.change),
        ...previewWire(report, wrap),
        ...(action === "rename" && { author_rename: authorWire(report.authorRename, wrap) }),
      };
    case "applied":
      return {
        ...base,
        outcome: action === "rename" ? "renamed" : "removed",
        ...actionWire(action, { ...report.change, bookIds: report.bookIds }),
        book_count: report.bookCount,
        confirmed_by_reread: report.confirmedByReRead,
      };
  }
}

const previewWire = (preview: ItemChangePreview, wrap: WrapBookText): JsonObject => ({
  book_count: preview.bookCount,
  other_book_count: preview.otherBookCount,
  books: preview.books.map(({ id, title, authors, link }) => ({
    book_id: id,
    title: wrap(title),
    authors: wrap(authors.join(", ")),
    link,
  })),
  changed_since_preview: preview.changedSincePreview,
  ...(preview.hints && { hints: preview.hints }),
  confirmation: preview.confirmation,
  expires_at: preview.expiresAt,
});

/** The report as text; `wrap` fences the titles and authors. */
function textOf(report: ItemChangeReport, wrap: WrapBookText): string {
  switch (report.outcome) {
    case "preview":
      return formatItemPreview(report, wrap);
    case "applied":
      return formatItemApplied(report);
    case "nothing_to_change":
      return formatItemNothingToChange(report);
    case "declined":
      return formatItemDeclined(report);
  }
}

/** The Library and the Books a Preview lists or a change reached, for the Server log. */
export function itemFacts(report: ItemChangeReport): OutcomeFacts {
  if (report.outcome === "declined") return { libraryId: report.libraryId };
  const { libraryId } = report.change;
  if (report.outcome === "preview") return { libraryId, bookIds: report.books.map((book) => book.id) };
  return report.outcome === "applied" ? { libraryId, bookIds: report.bookIds } : { libraryId };
}

/** One call's report or failure as its tool's result. */
export function itemResult(
  nonces: NonceSource,
  action: ItemAction,
  report: Result<ItemChangeReport, ChangeCategoryItemError>,
): ToolResult {
  if (!report.ok) {
    const { error } = report;
    return toolError(error.code, describeItemError(error, action), { libraryId: failedLibraryId(error) });
  }
  return fencedToolOk(nonces, {
    text: (fence) => textOf(report.value, (text) => fence.wrap(text)),
    data: report.value,
    fenceData: wireOf,
    facts: itemFacts(report.value),
  });
}

function describeItemError(error: ChangeCategoryItemError, action: ItemAction): string {
  switch (error.code) {
    case "confirmation_invalid":
      return describeConfirmationRefused(error, ITEM_CALLS[action]);
    case "invalid_input":
      return describeItemInvalid(error);
    case "category_item_not_found":
      return describeItemNotFound(error);
    case "calibre_too_old":
      return describeTooOldForItems(error);
    case "write_unconfirmed":
      // Only the items write can go unanswered, and the use-case always checks it by a read.
      return "change" in error ? describeItemUnconfirmed(error) : describeSharedError(error);
    default:
      return describeSharedError(error);
  }
}
