// calibre_show_book: opens a Book's PDF in the Reader at a page or a character offset (ADR-0051, #713,
// #715). Its text names the Book, the PDF, the page of how many, where calibre_read_book reads it and the
// section there, complete without the Reader; the Reader's Handle rides on the `Widget handle:` line for
// the app-only calibre_reader_bytes.
import { Inject, Injectable } from "@nestjs/common";
import { Tool, type McpContext } from "@nestjs/mcp";
import { z } from "zod";
import { NONCE_SOURCE, type NonceSource } from "../app/ports/runtime.js";
import { SHOW_BOOK, type ShowBook, type ShowBookError, type ShowBookResult } from "../app/show-book.js";
import { describeBookNotFound } from "../domain/book/book-details.js";
import { isExtractionError } from "../domain/book-text/extraction-error.js";
import { fenceLongValues, LONG_VALUE_CLAUSE } from "../domain/book-text/long-value.js";
import { describeSharedError } from "../domain/diagnosis/shared-error.js";
import { QUOTE_CHARS } from "../domain/widget/reader-quote.js";
import type { Toolset } from "../domain/kernel/toolset.js";
import {
  describeInvalidPlace,
  describeNoPdf,
  describeOffsetOutOfRange,
  describeOffsetWithoutText,
  describePageOutOfRange,
  formatPlaceLines,
  formatShownBook,
} from "../domain/widget/reader-text.js";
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
  page: CoercedInt().optional().describe("The PDF page to open, from 1. Omit for the first page. Not with offset."),
  offset: CoercedInt()
    .optional()
    .describe(
      "A character offset into the PDF's Book text, from a Passage of calibre_search_in_book or a section of " +
        "calibre_get_book_outline: opens the page that holds it. Not with page.",
    ),
  format: z
    .string()
    .optional()
    .describe(
      "The Format the offset came from. The Reader opens PDF only, so any other is refused. Needed with offset " +
        "when calibre_read_book reads another Format of the Book by default (EPUB, Markdown): get the offset with format=PDF.",
    ),
  highlight: z
    .string()
    .optional()
    .describe(
      `A short quote from the opened page, at most ${QUOTE_CHARS} characters, for the Reader to mark there for the moment: ` +
        "a sentence of a Passage works. The Reader finds it, ignoring line breaks, spaces and punctuation, and " +
        "marks the first match, or with offset the match nearest to it; this server does not search for it and " +
        "saves nothing.",
    ),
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
  offset: z.number().int().nullable().describe("The offset opened at; null by page."),
  quote: z.string().nullable().describe("Book text at offset."),
  highlight: z.string().nullable(),
  section: z.string().nullable().describe("Outline section title."),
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
    offset: shown.offset,
    quote: shown.quote === null ? null : wrap(shown.quote),
    highlight: shown.highlight,
    section: shown.section === null ? null : wrap(shown.section),
    widget_handle: widgetHandle,
  };
}

function describeError(error: ShowBookError): string {
  switch (error.code) {
    case "format_not_found":
      return describeNoPdf(error);
    case "invalid_position":
      return "offset" in error ? describeOffsetOutOfRange(error) : describePageOutOfRange(error);
    case "invalid_input":
      return describeInvalidPlace(error);
    case "book_not_found":
      return describeBookNotFound(error);
    default:
      // an extraction fails the call only for an offset: a page opens without the Book text
      return isExtractionError(error) ? describeOffsetWithoutText(error) : describeSharedError(error);
  }
}

/** `calibre_show_book`: opens one Book's PDF in the Reader at a place, its text complete without it. */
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
      "Show me one of my books in the reader beside the chat: its PDF drawn page by page as printed, opened at a page " +
      "or at the offset of a Passage or an Outline section. Use it when I want to see the pages themselves. " +
      "Not for reading a Book's text yourself: use calibre_read_book instead, at the offset this result gives for the page. " +
      "Not calibre_open_book, which opens Calibre's own desktop viewer. A Book without a PDF comes back as a " +
      "format_not_found error; a page or offset past the end as invalid_position; page with offset, a format but " +
      `PDF, an offset of another Format's text, or a highlight over ${QUOTE_CHARS} characters, as invalid_input. ` +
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
      offset: input.offset,
      format: input.format,
      highlight: input.highlight,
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
          { ...shown.value, placeLines: formatPlaceLines(shown.value, fence) },
          handle,
          fenceLongValues((text) => fence.wrap(text)),
        ),
      data: shown.value,
      fenceData: (value, wrap) => wireOf(value, handle, wrap),
      facts: { libraryId: shown.value.libraryId, bookIds: [shown.value.book.id] },
    });
  }
}
