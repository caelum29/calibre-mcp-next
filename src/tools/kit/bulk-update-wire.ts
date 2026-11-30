// The structuredContent of calibre_update_books (#243 to #246): its output schema and the report
// under its wire names, field by field (ADR-0008). Each Book lists the Fields that change for it in
// `changed`, tags among them; a search's Preview counts what it does not list (ADR-0035).
import { z } from "zod";
import type { JsonObject } from "../../domain/kernel/json.js";
import {
  bulkUpdateBookIds,
  isSearchPreview,
  type BookOutcome,
  type BulkBook,
  type BulkUpdate,
  type BulkUpdatePreview,
  type BulkUpdateReport,
  type ChangedBook,
} from "../../domain/write/bulk-update-report.js";
import { listedBooks, summarisesBulkUpdate } from "../../domain/write/bulk-update-text.js";
import type { WrapBookText } from "./fenced-result.js";

/**
 * A Field's value before or after the change, as Calibre stores it: any JSON value, since a custom
 * column's datatype sets its shape; spelled out, the shapes would cost the schema budget (ADR-0010).
 */
const storedValue = z.unknown();

/** structuredContent of calibre_update_books, every per-Book field required (ADR-0010). */
export const updateBooksOutput = z.object({
  outcome: z.enum(["preview", "nothing_to_change", "declined", "updated"]),
  library_id: z.string(),
  book_ids: z.array(z.number()),
  books: z.array(
    z.object({
      book_id: z.number(),
      title: z.string(),
      authors: z.string(),
      link: z.string(),
      outcome: z.enum(["changes", "applied", "unchanged", "failed", "unconfirmed", "not_attempted"]),
      // The Fields that change, tags among them; empty for a Book the change leaves as it is (#246).
      changed: z.array(z.object({ field: z.string(), before: storedValue, after: storedValue })),
      error_code: z.string().nullable(),
      confirmed_by_reread: z.boolean(),
    }),
  ),
  unchanged: z.array(z.number()),
  not_found: z.array(z.number()),
  retry_ids: z.array(z.number()),
  confirmation: z.string().nullable(),
  expires_at: z.string().nullable(),
  // A search Selection's (#244): its query, and in its Preview the counts of what it does not list.
  query: z.string().optional(),
  found: z.number().optional(),
  unlisted_count: z.number().optional(),
  unchanged_count: z.number().optional(),
  // A Preview's renames that change only the case of a tag: Calibre renames it on every Book (#245).
  case_renames: z
    .array(z.object({ from: z.string(), to: z.string(), book_count: z.number(), outside_count: z.number() }))
    .optional(),
  // An applied change's: its applied Books, and whether only the failed ones are listed (ADR-0010).
  applied: z.array(z.number()).optional(),
  summarised: z.boolean().optional(),
});

/** The Fields that change on one Book, tags first when they change, under their wire names (#246). */
function changedWire({ tags, fields = [] }: Partial<Pick<ChangedBook, "tags" | "fields">>): JsonObject[] {
  const tagsChange = tags !== undefined && JSON.stringify(tags.before) !== JSON.stringify(tags.after);
  return [...(tagsChange ? [{ field: "tags", before: tags.before, after: tags.after }] : []), ...fields];
}

/** One Book under its wire names; titles and authors fenced (#117). */
function bookWire(book: BulkBook & { outcome: string } & Partial<ChangedBook>, wrap: WrapBookText): JsonObject {
  return {
    book_id: book.id,
    title: wrap(book.title),
    authors: wrap(book.authors.join(", ")),
    link: book.link,
    outcome: book.outcome,
    changed: changedWire(book),
    error_code: null,
    confirmed_by_reread: false,
  };
}

const outcomeWire = (book: BookOutcome, wrap: WrapBookText): JsonObject => {
  const wire = bookWire(book, wrap);
  if (book.outcome === "applied") return { ...wire, confirmed_by_reread: book.confirmedByReRead };
  return "error" in book ? { ...wire, error_code: book.error.code } : wire;
};

const NO_CONFIRMATION = { confirmation: null, expires_at: null };
/** The lists of a report that names no Book by outcome. */
const NOTHING = { books: [], unchanged: [], not_found: [], retry_ids: [] };

/** The reach of each change of case under its wire names; absent when there is none (#245). */
const caseRenamesWire = ({ caseRenames }: BulkUpdatePreview): JsonObject =>
  caseRenames === undefined
    ? {}
    : {
        case_renames: caseRenames.map(({ from, to, bookCount, outsideCount }) => ({
          from,
          to,
          book_count: bookCount,
          outside_count: outsideCount,
        })),
      };

/** A Preview under its wire names: a search's counts what it does not list (ADR-0035). */
function previewWire(report: BulkUpdatePreview, wrap: WrapBookText): JsonObject {
  const base = {
    books: report.books.map((book) => bookWire({ ...book, outcome: "changes" }, wrap)),
    retry_ids: [],
    confirmation: report.confirmation,
    expires_at: report.expiresAt,
    ...caseRenamesWire(report),
  };
  if (!isSearchPreview(report)) return { ...base, unchanged: report.unchanged, not_found: report.notFound };
  const { query, found, unlistedCount, unchangedCount } = report;
  return {
    ...base,
    unchanged: [],
    not_found: [],
    query,
    found,
    unlisted_count: unlistedCount,
    unchanged_count: unchangedCount,
  };
}

/** An applied change under its wire names; over the budget, only the failed Books are listed (ADR-0010). */
function updateWire(report: BulkUpdate, wrap: WrapBookText): JsonObject {
  const summarised = summarisesBulkUpdate(report);
  const listed = listedBooks(report, summarised);
  const idsOf = (outcome: BookOutcome["outcome"]) =>
    report.books.flatMap((book) => (book.outcome === outcome ? [book.id] : []));
  return {
    books: listed.map((book) => outcomeWire(book, wrap)),
    unchanged: idsOf("unchanged"),
    not_found: report.notFound,
    retry_ids: report.retryIds,
    applied: idsOf("applied"),
    summarised,
    ...NO_CONFIRMATION,
    ...queryWire(report.query),
  };
}

/** The report under its wire names (ADR-0008, *Wire names*). */
export function bulkUpdateWireOf(report: BulkUpdateReport, wrap: WrapBookText): JsonObject {
  const base = { outcome: report.outcome, library_id: report.libraryId, book_ids: bulkUpdateBookIds(report) };
  switch (report.outcome) {
    case "declined":
      return { ...base, ...NOTHING, ...NO_CONFIRMATION, ...queryWire(report.query) };
    case "nothing_to_change":
      return {
        ...base,
        ...NOTHING,
        unchanged: report.unchanged,
        not_found: report.notFound,
        ...NO_CONFIRMATION,
        ...queryWire(report.query),
      };
    case "preview":
      return { ...base, ...previewWire(report, wrap) };
    case "updated":
      return { ...base, ...updateWire(report, wrap) };
  }
}

const queryWire = (query: string | undefined): JsonObject => (query === undefined ? {} : { query });
