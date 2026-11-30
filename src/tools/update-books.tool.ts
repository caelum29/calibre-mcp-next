// calibre_update_books: one tag change (add, remove, rename) to many Books, named by book_ids or by a
// Calibre query, only on the human's Confirmation of the Preview (ADR-0003, ADR-0035). A client that
// declares form elicitation gets the Preview as a form and the writes on the human's yes; any other
// connection gets the in-band Preview and confirms with its confirmation token (ADR-0034). Listed only
// with the Write gate on (ADR-0009).
import { Inject, Injectable } from "@nestjs/common";
import { Tool, type McpContext } from "@nestjs/mcp";
import { z } from "zod";
import { NONCE_SOURCE, type NonceSource } from "../app/ports/runtime.js";
import { UPDATE_BOOKS, type UpdateBooks, type UpdateBooksError, type UpdateBooksRequest } from "../app/update-books.js";
import { confirmationPath } from "../domain/diagnosis/client-capabilities.js";
import { describeSharedError } from "../domain/diagnosis/shared-error.js";
import type { JsonObject } from "../domain/kernel/json.js";
import type { Result } from "../domain/kernel/result.js";
import {
  describeBulkUpdateInvalid,
  describeNoBookMatches,
  MAX_BOOK_IDS,
  MAX_QUERY_BOOKS,
} from "../domain/write/bulk-update.js";
import {
  bulkUpdateBookIds,
  isSearchPreview,
  type BookOutcome,
  type BulkBook,
  type BulkUpdate,
  type BulkUpdatePreview,
  type BulkUpdateReport,
  type TagDiff,
} from "../domain/write/bulk-update-report.js";
import {
  describeBulkConfirmationRefused,
  formatBulkUpdate,
  formatBulkUpdateDeclined,
  formatBulkUpdatePreview,
  formatBulkUpdateQuestion,
  formatNothingToChange,
  listedBooks,
  summarisesBulkUpdate,
} from "../domain/write/bulk-update-text.js";
import { describeNoBookFound } from "../domain/write/removal.js";
import { CoercedInt, jsonArray } from "./kit/coerce.js";
import { clientCapabilitiesOf, confirmationAnswer, elicitConfirmation } from "./kit/elicitation.js";
import { fencedToolOk, type WrapBookText } from "./kit/fenced-result.js";
import { failedLibraryId, inputRequiredWith, toolError } from "./kit/result.js";
import type { InputRequiredResult, ToolResult } from "./kit/types.js";

const updateBooksInput = z.object({
  book_ids: jsonArray(CoercedInt())
    .optional()
    .describe(
      `The book_ids to change, as calibre_find_books or calibre_get_book gives them, up to ${MAX_BOOK_IDS} ([12, 15, 40]).`,
    ),
  query: z
    .string()
    .optional()
    .describe(
      `A Calibre search naming the Books instead of book_ids, up to ${MAX_QUERY_BOOKS} Books (tags:"=python" and not identifiers:isbn:true).`,
    ),
  library_id: z
    .string()
    .optional()
    .describe(
      "Library ID (or display name) from calibre_list_libraries. Required when the Content Server serves more than one Library.",
    ),
  add_tags: jsonArray(z.string())
    .optional()
    .describe('Tags to add to each Book, kept in the spelling the Library already uses (["to-check"]).'),
  remove_tags: jsonArray(z.string())
    .optional()
    .describe('Tags to drop from each Book that has them, in any case (["unread"]).'),
  rename_tags: jsonArray(
    z.object({
      from: z.string().describe("The tag to rename, in any case (js)."),
      to: z.string().describe("Its new name (JavaScript)."),
    }),
  )
    .optional()
    .describe(
      'Tags to rename on each Book that has them, in its place ([{ from: "js", to: "JavaScript" }]). A change of case alone (python to Python) renames the tag on every Book of the Library, and the Preview says how many.',
    ),
  confirmation: z
    .string()
    .optional()
    .describe(
      "Only when the Preview asked for it: the confirmation it gave, passed after the user said yes. Clients that ask the user themselves never need it.",
    ),
});

/** A Book's tags before or after; null for a Book the change leaves as it is. */
const nullableTags = z.array(z.string()).nullable();

const updateBooksOutput = z.object({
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
      tags_before: nullableTags,
      tags_after: nullableTags,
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

type UpdateBooksInput = z.infer<typeof updateBooksInput>;

/** One Book under its wire names; titles and authors fenced (#117). */
function bookWire(book: BulkBook & { outcome: string; tags?: TagDiff }, wrap: WrapBookText): JsonObject {
  const diff = book.tags;
  return {
    book_id: book.id,
    title: wrap(book.title),
    authors: wrap(book.authors.join(", ")),
    link: book.link,
    outcome: book.outcome,
    tags_before: diff?.before ?? null,
    tags_after: diff?.after ?? null,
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
function wireOf(report: BulkUpdateReport, wrap: WrapBookText): JsonObject {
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

/** The report as text; `wrap` fences the titles and authors. */
function textOf(report: BulkUpdateReport, wrap: WrapBookText): string {
  switch (report.outcome) {
    case "preview":
      return formatBulkUpdatePreview(report, wrap);
    case "nothing_to_change":
      return formatNothingToChange(report);
    case "declined":
      return formatBulkUpdateDeclined(report);
    case "updated":
      return formatBulkUpdate(report, wrap);
  }
}

/** `calibre_update_books`: add, remove and rename tags on many Books once the human confirmed the Preview. */
@Injectable()
export class UpdateBooksTool {
  // Explicit @Inject: the build does not emit decorator metadata (see AGENTS.md).
  constructor(
    @Inject(UPDATE_BOOKS) private readonly run: UpdateBooks,
    @Inject(NONCE_SOURCE) private readonly nonces: NonceSource,
  ) {}

  @Tool({
    name: "calibre_update_books",
    title: "Update many books",
    description:
      `Change tags or other metadata of many books at once: up to ${MAX_BOOK_IDS} picked by id, or up to ` +
      `${MAX_QUERY_BOOKS} that a Calibre search finds (query). Use it when the user ` +
      "asks to add, remove or rename tags on several Books: an added tag keeps the spelling the Library already uses, " +
      "and each Book's other tags stay in their order. Nothing changes without the user's yes: clients that can " +
      "ask the user show them each changing Book's tags before and after; in other clients the first call returns " +
      "a Preview with a link to each Book in Calibre and a confirmation, which you show the user and pass back in " +
      "a second call only after the user agrees. Each Book is written on its own; a refused write stops the rest, " +
      "and the result gives every Book's outcome and the retry_ids. A call that names no Library while several " +
      "are served fails with an error that lists them. Not for one Book's title, ISBN or other Fields: use " +
      "calibre_update_book instead.",
    inputSchema: updateBooksInput,
    outputSchema: updateBooksOutput,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  })
  /** The Preview as a form for the human or as an in-band result, or the writes their yes applies. */
  async updateBooks(input: UpdateBooksInput, ctx: McpContext): Promise<ToolResult | InputRequiredResult> {
    const request: UpdateBooksRequest = {
      ids: input.book_ids,
      query: input.query,
      library: input.library_id,
      addTags: input.add_tags,
      removeTags: input.remove_tags,
      renameTags: input.rename_tags,
    };
    if (confirmationPath(clientCapabilitiesOf(ctx)) === "in_band") {
      const token = input.confirmation;
      return this.#result(
        await this.run({ ...request, confirmation: token === undefined ? undefined : { token, accepted: true } }),
        input,
      );
    }
    // The human answers here, so a confirmation the model passes is never a yes (ADR-0003 point 1).
    const report = await this.run({ ...request, confirmation: confirmationAnswer(ctx) });
    if (!report.ok || report.value.outcome !== "preview") return this.#result(report, input);
    const preview = report.value;
    return inputRequiredWith(
      elicitConfirmation({ message: formatBulkUpdateQuestion(preview), token: preview.confirmation }),
      { libraryId: preview.libraryId, bookIds: bulkUpdateBookIds(preview) },
    );
  }

  #result(report: Result<BulkUpdateReport, UpdateBooksError>, input: UpdateBooksInput): ToolResult {
    if (!report.ok) {
      const facts = { libraryId: failedLibraryId(report.error), bookIds: input.book_ids ?? [] };
      return toolError(report.error.code, describeUpdateError(report.error), facts);
    }
    const { value } = report;
    return fencedToolOk(this.nonces, {
      text: (fence) => textOf(value, (text) => fence.wrap(text)),
      data: value,
      fenceData: wireOf,
      facts: { libraryId: value.libraryId, bookIds: bulkUpdateBookIds(value) },
    });
  }
}

function describeUpdateError(error: UpdateBooksError): string {
  switch (error.code) {
    case "invalid_input":
      return describeBulkUpdateInvalid(error);
    case "confirmation_invalid":
      return describeBulkConfirmationRefused(error);
    case "book_not_found":
      return "query" in error ? describeNoBookMatches(error) : describeNoBookFound(error);
    default:
      return describeSharedError(error);
  }
}
