// calibre_update_books: one tag change (add, remove, rename) or Fields set to one value (#246) for
// many Books, named by book_ids or by a Calibre query, only on the human's Confirmation of the Preview (ADR-0003, ADR-0035). A client that
// declares form elicitation gets the Preview as a form and the writes on the human's yes; any other
// connection gets the in-band Preview and confirms with its confirmation token (ADR-0034). Listed only
// with the Write gate on (ADR-0009).
import { Inject, Injectable } from "@nestjs/common";
import { Tool, type McpContext } from "@nestjs/mcp";
import { z } from "zod";
import { NONCE_SOURCE, type NonceSource } from "../app/ports/runtime.js";
import { UPDATE_BOOKS, type UpdateBooks, type UpdateBooksError, type UpdateBooksRequest } from "../app/update-books.js";
import { describeSharedError } from "../domain/diagnosis/shared-error.js";
import type { Result } from "../domain/kernel/result.js";
import {
  describeBulkInvalid,
  describeNoBookMatches,
  MAX_BOOK_IDS,
  MAX_QUERY_BOOKS,
} from "../domain/write/bulk-update.js";
import { bulkUpdateBookIds, type BulkUpdateReport } from "../domain/write/bulk-update-report.js";
import {
  BULK_UPDATE_CALL,
  formatBulkUpdate,
  formatBulkUpdateDeclined,
  formatBulkUpdatePreview,
  formatBulkUpdateQuestion,
  formatNothingToChange,
} from "../domain/write/bulk-update-text.js";
import { describeConfirmationRefused } from "../domain/write/confirmation-text.js";
import { describeNoBookFound } from "../domain/write/removal.js";
import { jsonArray } from "./kit/coerce.js";
import { bookIdsParam, namedBookIds } from "./kit/book-id.js";
import { bulkUpdateWireOf, updateBooksOutput } from "./kit/bulk-update-wire.js";
import { FIELD_PARAMS, fieldEditsOf, SHARED_FIELD_TEXT } from "./kit/field-params.js";
import { confirmedWrite } from "./kit/confirmed-write.js";
import { fencedToolOk, type WrapBookText } from "./kit/fenced-result.js";
import { failedLibraryId, toolError } from "./kit/result.js";
import type { InputRequiredResult, ToolResult } from "./kit/types.js";
import type { Toolset } from "../domain/kernel/toolset.js";

/** What a Field one Book holds alone says: the call is refused, and the tool that sets it. */
const ONE_BOOK_ONLY = "Refused here: one Book's own, never set on many. Use calibre_update_book.";

const updateBooksInput = z.object({
  book_ids: bookIdsParam(
    `For chosen Books (a condition goes in query): book_ids as calibre_find_books or calibre_get_book gives them, up to ${MAX_BOOK_IDS} ([12, 15, 40]).`,
  ).optional(),
  query: z
    .string()
    .optional()
    .describe(
      `The user's condition as a Calibre search, instead of book_ids, up to ${MAX_QUERY_BOOKS} Books (formats:"=MOBI" and not identifiers:isbn:true). Pass it here directly, with no calibre_find_books call first: the Preview counts what it finds.`,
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
      'Tags to rename on each Book that has them, in its place ([{ from: "js", to: "JavaScript" }]). A change of case alone (python to Python) is refused: it would rename the tag on every Book.',
    ),
  tags: FIELD_PARAMS.tags.describe(
    "All tags of each Book, no comma inside one; replaces its whole list, dropping every other tag ([] clears them). Not with add_tags, remove_tags or rename_tags.",
  ),
  authors: FIELD_PARAMS.authors.describe(
    "All authors of each Book, in order, one per entry (no &); replaces the list.",
  ),
  series: FIELD_PARAMS.series.describe(SHARED_FIELD_TEXT.series),
  rating: FIELD_PARAMS.rating.describe(SHARED_FIELD_TEXT.rating),
  publisher: FIELD_PARAMS.publisher.describe(SHARED_FIELD_TEXT.publisher),
  pubdate: FIELD_PARAMS.pubdate.describe(SHARED_FIELD_TEXT.pubdate),
  languages: FIELD_PARAMS.languages.describe(SHARED_FIELD_TEXT.languages),
  custom_fields: FIELD_PARAMS.custom_fields.describe(SHARED_FIELD_TEXT.custom_fields),
  // Taken only to be refused with a steer: dropped in silence, one would look applied (#246).
  title: FIELD_PARAMS.title.describe(ONE_BOOK_ONLY),
  series_index: FIELD_PARAMS.series_index.describe(ONE_BOOK_ONLY),
  identifiers: FIELD_PARAMS.identifiers.describe(ONE_BOOK_ONLY),
  comments: FIELD_PARAMS.comments.describe(ONE_BOOK_ONLY),
  confirmation: z
    .string()
    .optional()
    .describe(
      "Only when the Preview asked for it: the confirmation it gave, passed after the user said yes. Clients that ask the user themselves never need it.",
    ),
});

type UpdateBooksInput = z.infer<typeof updateBooksInput>;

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

/** `calibre_update_books`: change tags and set Fields on many Books once the human confirmed the Preview. */
@Injectable()
export class UpdateBooksTool {
  /** Listed only when CALIBRE_MCP_TOOLSETS turns this Toolset on (#178). */
  static readonly toolset: Toolset = "write";

  // Explicit @Inject: the build does not emit decorator metadata (see AGENTS.md).
  constructor(
    @Inject(UPDATE_BOOKS) private readonly run: UpdateBooks,
    @Inject(NONCE_SOURCE) private readonly nonces: NonceSource,
  ) {}

  @Tool({
    name: "calibre_update_books",
    title: "Update many books",
    description:
      "Change tags or other metadata of many books at once. When the user names books by a condition " +
      `(a format, a tag, an author), make one call with it as query, a Calibre search (up to ${MAX_QUERY_BOOKS} ` +
      `books), without calibre_find_books first: the Preview counts them and lists the first. Pass book_ids (up to ${MAX_BOOK_IDS}) only for books the user named ` +
      "or picked from a list. Use it to add, remove or rename tags, or to give the books one publisher, series, " +
      "rating, language, pubdate or custom column: a value the Library holds keeps its Library spelling, " +
      "and other tags keep their order. Not for renaming or removing a tag, series or publisher " +
      "on every Book that has it: use calibre_rename_category_item or calibre_remove_category_item instead. " +
      "Nothing changes without the user's yes: a client that can ask shows each changing Book's Fields " +
      "before and after; else the first call returns a Preview linking each Book in Calibre and a " +
      "confirmation to pass back in a second call only after the user agrees. " +
      "A write that fails stops the rest, and the result gives each Book's outcome and retry_ids. " +
      "Not for one Book's title, ISBN or other Fields: use calibre_update_book instead.",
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
      fields: fieldEditsOf(input),
    };
    return confirmedWrite(ctx, input.confirmation, {
      run: (confirmation) => this.run({ ...request, confirmation }),
      question: formatBulkUpdateQuestion,
      facts: (preview) => ({ libraryId: preview.libraryId, bookIds: bulkUpdateBookIds(preview) }),
      result: (report) => this.#result(report, input),
    });
  }

  #result(report: Result<BulkUpdateReport, UpdateBooksError>, input: UpdateBooksInput): ToolResult {
    if (!report.ok) {
      const facts = { libraryId: failedLibraryId(report.error), bookIds: (input.book_ids ?? []).flatMap(namedBookIds) };
      return toolError(report.error.code, describeUpdateError(report.error), facts);
    }
    const { value } = report;
    return fencedToolOk(this.nonces, {
      text: (fence) => textOf(value, (text) => fence.wrap(text)),
      data: value,
      fenceData: bulkUpdateWireOf,
      facts: { libraryId: value.libraryId, bookIds: bulkUpdateBookIds(value) },
    });
  }
}

function describeUpdateError(error: UpdateBooksError): string {
  switch (error.code) {
    case "invalid_input":
      return describeBulkInvalid(error);
    case "confirmation_invalid":
      return describeConfirmationRefused(error, BULK_UPDATE_CALL);
    case "book_not_found":
      return "query" in error ? describeNoBookMatches(error) : describeNoBookFound(error);
    default:
      return describeSharedError(error);
  }
}
