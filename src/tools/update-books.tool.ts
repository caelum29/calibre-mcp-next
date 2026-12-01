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
import { confirmationPath } from "../domain/diagnosis/client-capabilities.js";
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
  describeBulkConfirmationRefused,
  formatBulkUpdate,
  formatBulkUpdateDeclined,
  formatBulkUpdatePreview,
  formatBulkUpdateQuestion,
  formatNothingToChange,
} from "../domain/write/bulk-update-text.js";
import { describeNoBookFound } from "../domain/write/removal.js";
import { CoercedInt, jsonArray } from "./kit/coerce.js";
import { bulkUpdateWireOf, updateBooksOutput } from "./kit/bulk-update-wire.js";
import { FIELD_PARAMS, fieldEditsOf, SHARED_FIELD_TEXT } from "./kit/field-params.js";
import { clientCapabilitiesOf, confirmationAnswer, elicitConfirmation } from "./kit/elicitation.js";
import { fencedToolOk, type WrapBookText } from "./kit/fenced-result.js";
import { failedLibraryId, inputRequiredWith, toolError } from "./kit/result.js";
import type { InputRequiredResult, ToolResult } from "./kit/types.js";

/** What a Field one Book holds alone says: the call is refused, and the tool that sets it. */
const ONE_BOOK_ONLY = "Refused here: one Book's own, never set on many. Use calibre_update_book.";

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
      "asks to add, remove or rename tags on several Books, or to give them one publisher, series, rating, " +
      "language, pubdate or custom column: an added tag keeps the spelling the Library already uses, " +
      "and each Book's other tags stay in their order. Nothing changes without the user's yes: clients that can " +
      "ask the user show each changing Book's Fields before and after; in other clients the first call returns " +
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
      fields: fieldEditsOf(input),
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
      return describeBulkConfirmationRefused(error);
    case "book_not_found":
      return "query" in error ? describeNoBookMatches(error) : describeNoBookFound(error);
    default:
      return describeSharedError(error);
  }
}
