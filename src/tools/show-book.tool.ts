// calibre_show_book: opens a Book's PDF in the Reader at a page (ADR-0051, #713). Its text names the
// Book, the PDF, the page of how many and where calibre_read_book reads it, complete without the Reader;
// the Reader's Handle rides on the `Widget handle:` line for the app-only calibre_reader_bytes.
import { Inject, Injectable } from "@nestjs/common";
import { Tool, type McpContext } from "@nestjs/mcp";
import { z } from "zod";
import { NONCE_SOURCE, type NonceSource } from "../app/ports/runtime.js";
import { SHOW_BOOK, type ShowBook, type ShowBookError, type ShowBookResult } from "../app/show-book.js";
import { describeBookNotFound } from "../domain/book/book-details.js";
import { fenceLongValues, LONG_VALUE_CLAUSE } from "../domain/book-text/long-value.js";
import { describeSharedError } from "../domain/diagnosis/shared-error.js";
import type { Toolset } from "../domain/kernel/toolset.js";
import { describeNoPdf, describePageOutOfRange, formatShownBook } from "../domain/widget/reader-text.js";
import { bookIdParam, namedBookIds } from "./kit/book-id.js";
import { CoercedInt } from "./kit/coerce.js";
import { fencedToolOk, type WrapBookText } from "./kit/fenced-result.js";
import { failedLibraryId, toolError } from "./kit/result.js";
import type { ToolResult } from "./kit/types.js";
import { drawnWith, offeredHandle, READER_URI } from "./kit/widgets.js";

const showBookInput = z.object({
  book_id: bookIdParam(),
  library_id: z
    .string()
    .optional()
    .describe("Library ID (or display name) from calibre_list_libraries. Omit for the default Library."),
  page: CoercedInt().optional().describe("The PDF page to open, from 1. Omit for the first page."),
});

const showBookOutput = z.object({
  library_id: z.string(),
  book_id: z.number().int(),
  title: z.string(),
  authors: z.array(z.string()),
  format: z.string(),
  page: z.number().int(),
  page_count: z.number().int().nullable(),
  page_start: z
    .number()
    .int()
    .nullable()
    .describe("The page's first character in the Book text: calibre_read_book's offset."),
  page_end: z.number().int().nullable().describe("Where the page's text ends in the Book text, not included."),
  widget_handle: z.string().nullable(),
});

type ShowBookWire = z.infer<typeof showBookOutput>;

/** The opened Book under its wire names (ADR-0008, *Wire names*); a long title or author is fenced. */
function wireOf(shown: ShowBookResult, widgetHandle: string | null, wrap: WrapBookText): ShowBookWire {
  const long = fenceLongValues(wrap);
  return {
    library_id: shown.libraryId,
    book_id: shown.book.id,
    title: long(shown.book.title),
    authors: shown.book.authors.map((author) => long(author)),
    format: shown.format,
    page: shown.page,
    page_count: shown.pages?.count ?? null,
    page_start: shown.pages?.span.start ?? null,
    page_end: shown.pages?.span.end ?? null,
    widget_handle: widgetHandle,
  };
}

function describeError(error: ShowBookError): string {
  switch (error.code) {
    case "format_not_found":
      return describeNoPdf(error);
    case "invalid_position":
      return describePageOutOfRange(error);
    case "book_not_found":
      return describeBookNotFound(error);
    default:
      return describeSharedError(error);
  }
}

/** `calibre_show_book`: opens one Book's PDF in the Reader at a page, its text complete without it. */
@Injectable()
export class ShowBookTool {
  /** Listed only when CALIBRE_MCP_TOOLSETS turns this Toolset on (#178). */
  static readonly toolset: Toolset = "reader";

  // Explicit @Inject: the build does not emit decorator metadata (see AGENTS.md).
  constructor(
    @Inject(SHOW_BOOK) private readonly run: ShowBook,
    @Inject(NONCE_SOURCE) private readonly nonces: NonceSource,
  ) {}

  @Tool({
    name: "calibre_show_book",
    title: "Show a book in the reader",
    description:
      "Show me one of my books in the reader beside the chat: its PDF drawn page by page as printed, opened at a page. " +
      "Use it when I want to see the pages themselves. Not for reading a Book's text yourself: use calibre_read_book instead, " +
      "at the offset this result gives for the page. Not calibre_open_book, which opens Calibre's own desktop viewer. " +
      "A Book without a PDF comes back as a format_not_found error; a page past the end as invalid_position. " +
      LONG_VALUE_CLAUSE,
    inputSchema: showBookInput,
    outputSchema: showBookOutput,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    _meta: drawnWith(READER_URI),
  })
  async showBook(input: z.infer<typeof showBookInput>, ctx: McpContext): Promise<ToolResult> {
    const shown = await this.run({
      bookId: input.book_id,
      library: input.library_id,
      page: input.page,
      signal: ctx.signal,
    });
    if (!shown.ok) {
      const facts = { libraryId: failedLibraryId(shown.error), bookIds: namedBookIds(input.book_id) };
      return toolError(shown.error.code, describeError(shown.error), facts);
    }
    const handle = offeredHandle(shown.value.handle);
    return fencedToolOk(this.nonces, {
      text: (fence) =>
        formatShownBook(
          shown.value,
          handle,
          fenceLongValues((text) => fence.wrap(text)),
        ),
      data: shown.value,
      fenceData: (value, wrap) => wireOf(value, handle, wrap),
      facts: { libraryId: shown.value.libraryId, bookIds: [shown.value.book.id] },
    });
  }
}
