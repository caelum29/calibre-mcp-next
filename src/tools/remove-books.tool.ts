// calibre_remove_books: move Books to Calibre's trash, only on the human's Confirmation of the
// Preview (ADR-0003). A client that declares form elicitation gets the Preview as a form and the
// removal on the human's yes; any other connection gets the in-band Preview and confirms with its
// confirmation token (ADR-0034). Listed only with the Write gate on (ADR-0009).
import { Inject, Injectable } from "@nestjs/common";
import { Tool, type McpContext } from "@nestjs/mcp";
import { z } from "zod";
import { REMOVE_BOOKS, type RemoveBooks, type RemoveBooksError } from "../app/remove-books.js";
import { NONCE_SOURCE, type NonceSource } from "../app/ports/runtime.js";
import { confirmationPath } from "../domain/diagnosis/client-capabilities.js";
import { describeSharedError } from "../domain/diagnosis/shared-error.js";
import type { JsonObject } from "../domain/kernel/json.js";
import type { Result } from "../domain/kernel/result.js";
import {
  describeConfirmationRefused,
  describeNoBookFound,
  describeRemovalUnconfirmed,
  formatRemoval,
  formatRemovalDeclined,
  formatRemovalPreview,
  formatRemovalQuestion,
  isRemovalUnconfirmed,
  removalBookIds,
  type RemovalBook,
  type RemovalReport,
} from "../domain/write/removal.js";
import { CoercedInt, jsonArray } from "./kit/coerce.js";
import { clientCapabilitiesOf, confirmationAnswer, elicitConfirmation } from "./kit/elicitation.js";
import { fencedToolOk, type WrapBookText } from "./kit/fenced-result.js";
import { failedLibraryId, inputRequiredWith, toolError } from "./kit/result.js";
import type { InputRequiredResult, ToolResult } from "./kit/types.js";

/** A Preview a human reads in one go. */
const MAX_BOOKS = 50;

const removeBooksInput = z.object({
  book_ids: jsonArray(CoercedInt(), { min: 1, max: MAX_BOOKS }).describe(
    `The book_ids to remove, as calibre_find_books or calibre_get_book gives them, up to ${MAX_BOOKS} ([3, 4]).`,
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

const removeBooksOutput = z.object({
  outcome: z.enum(["preview", "removed", "declined"]),
  library_id: z.string(),
  book_ids: z.array(z.number()),
  books: z.array(z.object({ book_id: z.number(), title: z.string(), authors: z.string(), link: z.string() })),
  not_found: z.array(z.number()),
  confirmation: z.string().nullable(),
  expires_at: z.string().nullable(),
  confirmed_by_reread: z.boolean(),
});

type RemoveBooksInput = z.infer<typeof removeBooksInput>;

const bookWire = (book: RemovalBook, wrap: WrapBookText): JsonObject => ({
  book_id: book.id,
  title: wrap(book.title),
  authors: wrap(book.authors.join(", ")),
  link: book.link,
});

const NO_CONFIRMATION = { confirmation: null, expires_at: null };

/** The report under its wire names (ADR-0008, *Wire names*); titles and authors fenced (#117). */
function wireOf(report: RemovalReport, wrap: WrapBookText): JsonObject {
  const base = { outcome: report.outcome, library_id: report.libraryId };
  switch (report.outcome) {
    case "declined":
      return {
        ...base,
        book_ids: report.bookIds,
        books: [],
        not_found: [],
        ...NO_CONFIRMATION,
        confirmed_by_reread: false,
      };
    case "preview":
      return {
        ...base,
        ...booksWire(report.books, report.notFound, wrap),
        confirmation: report.confirmation,
        expires_at: report.expiresAt,
        confirmed_by_reread: false,
      };
    case "removed":
      return {
        ...base,
        ...booksWire(report.books, report.notFound, wrap),
        ...NO_CONFIRMATION,
        confirmed_by_reread: report.confirmedByReRead,
      };
  }
}

const booksWire = (books: readonly RemovalBook[], notFound: number[], wrap: WrapBookText): JsonObject => ({
  book_ids: books.map((book) => book.id),
  books: books.map((book) => bookWire(book, wrap)),
  not_found: notFound,
});

/** The report as text; `wrap` fences the titles and authors. */
function textOf(report: RemovalReport, wrap: WrapBookText): string {
  switch (report.outcome) {
    case "preview":
      return formatRemovalPreview(report, wrap);
    case "removed":
      return formatRemoval(report, wrap);
    case "declined":
      return formatRemovalDeclined(report);
  }
}

/** `calibre_remove_books`: move Books to Calibre's trash once the human confirmed the Preview. */
@Injectable()
export class RemoveBooksTool {
  // Explicit @Inject: the build does not emit decorator metadata (see AGENTS.md).
  constructor(
    @Inject(REMOVE_BOOKS) private readonly run: RemoveBooks,
    @Inject(NONCE_SOURCE) private readonly nonces: NonceSource,
  ) {}

  @Tool({
    name: "calibre_remove_books",
    title: "Remove books from Calibre",
    description:
      `Remove books from my Calibre library, up to ${MAX_BOOKS} per call. They go to Calibre's trash, where the user ` +
      "can restore them. Use it when the user asks to delete or remove Books. Nothing is removed without the user's " +
      "yes: clients that can ask the user show them the list and remove on their answer; in other clients the first " +
      "call returns a Preview (each Book with its title, authors and a link to open it in Calibre) and a " +
      "confirmation, which you show the user and pass back in a second call only after the user agrees. The Preview " +
      "reports ids that are not Books; a confirmation expires, and is refused when a Book changed after the Preview. " +
      "A call that names no Library while several are served fails with an error that lists them. Find the " +
      "book_ids with calibre_find_books first. Not for editing a Book: use calibre_update_book instead.",
    inputSchema: removeBooksInput,
    outputSchema: removeBooksOutput,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  })
  /** The Preview as a form for the human or as an in-band result, or the removal their yes applies. */
  async removeBooks(input: RemoveBooksInput, ctx: McpContext): Promise<ToolResult | InputRequiredResult> {
    const request = { ids: input.book_ids, library: input.library_id };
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
      elicitConfirmation({ message: formatRemovalQuestion(preview), token: preview.confirmation }),
      {
        libraryId: preview.libraryId,
        bookIds: removalBookIds(preview),
      },
    );
  }

  #result(report: Result<RemovalReport, RemoveBooksError>, input: RemoveBooksInput): ToolResult {
    if (!report.ok) {
      const facts = { libraryId: failedLibraryId(report.error), bookIds: input.book_ids };
      return toolError(report.error.code, describeRemoveError(report.error), facts);
    }
    const { value } = report;
    return fencedToolOk(this.nonces, {
      text: (fence) => textOf(value, (text) => fence.wrap(text)),
      data: value,
      fenceData: wireOf,
      facts: { libraryId: value.libraryId, bookIds: removalBookIds(value) },
    });
  }
}

function describeRemoveError(error: RemoveBooksError): string {
  switch (error.code) {
    case "confirmation_invalid":
      return describeConfirmationRefused(error);
    case "book_not_found":
      return describeNoBookFound(error);
    case "write_unconfirmed":
      // Only the delete-books write can go unanswered, and the use-case always checks it by a read.
      return isRemovalUnconfirmed(error) ? describeRemovalUnconfirmed(error) : describeSharedError(error);
    default:
      return describeSharedError(error);
  }
}
