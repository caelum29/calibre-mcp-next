// calibre_merge_books: merge duplicate Books into one, as Calibre's own merge does (ADR-0043), only on the
// human's Confirmation of the Preview (ADR-0003): asked in a form where the client can, else in-band with a
// confirmation token (ADR-0034). Listed only with the Write gate on (ADR-0009).
import { Inject, Injectable } from "@nestjs/common";
import { Tool, type McpContext } from "@nestjs/mcp";
import { z } from "zod";
import { MERGE_BOOKS, type MergeBooks, type MergeBooksError } from "../app/merge-books.js";
import { NONCE_SOURCE, type NonceSource } from "../app/ports/runtime.js";
import { describeSharedError } from "../domain/diagnosis/shared-error.js";
import type { Result } from "../domain/kernel/result.js";
import type { Toolset } from "../domain/kernel/toolset.js";
import { MAX_SOURCE_BOOKS, type MergeReport } from "../domain/write/book-merge.js";
import {
  describeMergeBookNotFound,
  describeMergeInvalid,
  formatBooksMerged,
  formatMergeDeclined,
  formatMergePreview,
  formatMergeQuestion,
  formatMergeStopped,
  MERGE_CALL,
} from "../domain/write/book-merge-text.js";
import { describeConfirmationRefused } from "../domain/write/confirmation-text.js";
import { bookIdParam, bookIdsParam, namedBookIds } from "./kit/book-id.js";
import { confirmedWrite } from "./kit/confirmed-write.js";
import { fencedToolOk, type WrapBookText } from "./kit/fenced-result.js";
import { mergeBooksOutput, mergeWireOf } from "./kit/merge-books-wire.js";
import { failedLibraryId, toolError } from "./kit/result.js";
import type { InputRequiredResult, ToolResult } from "./kit/types.js";

const mergeBooksInput = z.object({
  target_id: bookIdParam("The book_id of the Book to keep, the target_id calibre_find_duplicates gives (327)."),
  source_ids: bookIdsParam(
    `The book_ids to merge into it, up to ${MAX_SOURCE_BOOKS}, the one whose values count first at the front ([1429]).`,
  ),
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
});

type MergeBooksInput = z.infer<typeof mergeBooksInput>;

/** The report as text; `wrap` fences its long values. */
function textOf(report: MergeReport, wrap: WrapBookText): string {
  switch (report.outcome) {
    case "preview":
      return formatMergePreview(report, wrap);
    case "merged":
      return formatBooksMerged(report);
    case "stopped":
      return formatMergeStopped(report);
    case "declined":
      return formatMergeDeclined(report);
  }
}

const mergedIds = ({ targetId, sourceIds }: MergeReport): number[] => [targetId, ...sourceIds];

/** `calibre_merge_books`: merge Source Books into a Target Book once the human confirmed the Preview. */
@Injectable()
export class MergeBooksTool {
  /** Listed only when CALIBRE_MCP_TOOLSETS turns this Toolset on (#178). */
  static readonly toolset: Toolset = "write";

  // Explicit @Inject: the build does not emit decorator metadata (see AGENTS.md).
  constructor(
    @Inject(MERGE_BOOKS) private readonly run: MergeBooks,
    @Inject(NONCE_SOURCE) private readonly nonces: NonceSource,
  ) {}

  @Tool({
    name: "calibre_merge_books",
    title: "Merge duplicate books",
    description:
      "Merge duplicate books in my Calibre library into one, as Calibre's own merge does. Use it when the user asks to " +
      "merge copies of a book, with the target_id and source_ids calibre_find_duplicates gives. The Book to keep gets " +
      "the formats, empty Fields, tags, identifiers, comments, custom columns, data files and cover it lacks from up to " +
      `${MAX_SOURCE_BOOKS} Source Books; its own values win. The Source Books then go to Calibre's trash, where the user ` +
      "can restore them. Nothing is merged without the user's yes: clients that can ask the user show them the whole " +
      "merge and run it on their answer; in other clients the first call returns a Preview (each format and Field that " +
      "changes, how the Books differ, what is lost) and a confirmation, to show the user and pass back in a second call " +
      "once they agree. A confirmation expires, and is refused when a Book changed after the Preview. A step that " +
      "fails stops the rest. Not for merging two authors, tags, series or publishers: use calibre_rename_category_item " +
      "instead.",
    inputSchema: mergeBooksInput,
    outputSchema: mergeBooksOutput,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  })
  /** The Preview as a form for the human or as an in-band result, or the merge their yes applies. */
  async mergeBooks(input: MergeBooksInput, ctx: McpContext): Promise<ToolResult | InputRequiredResult> {
    const request = { targetId: input.target_id, sourceIds: input.source_ids, library: input.library_id };
    return confirmedWrite(ctx, input.confirmation, {
      run: (confirmation) => this.run({ ...request, confirmation }),
      question: formatMergeQuestion,
      facts: (preview) => ({ libraryId: preview.libraryId, bookIds: mergedIds(preview) }),
      result: (report) => this.#result(report, input),
    });
  }

  #result(report: Result<MergeReport, MergeBooksError>, input: MergeBooksInput): ToolResult {
    if (!report.ok) {
      const facts = {
        libraryId: failedLibraryId(report.error),
        bookIds: [input.target_id, ...input.source_ids].flatMap(namedBookIds),
      };
      return toolError(report.error.code, describeMergeError(report.error, input), facts);
    }
    const { value } = report;
    return fencedToolOk(this.nonces, {
      text: (fence) => textOf(value, (text) => fence.wrap(text)),
      data: value,
      fenceData: mergeWireOf,
      facts: { libraryId: value.libraryId, bookIds: mergedIds(value) },
    });
  }
}

function describeMergeError(error: MergeBooksError, { target_id }: MergeBooksInput): string {
  switch (error.code) {
    case "invalid_input":
      return describeMergeInvalid(error);
    case "confirmation_invalid":
      return describeConfirmationRefused(error, MERGE_CALL);
    case "book_not_found":
      return describeMergeBookNotFound(error, target_id);
    default:
      return describeSharedError(error);
  }
}
