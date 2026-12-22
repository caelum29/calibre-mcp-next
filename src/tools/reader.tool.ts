// calibre_reader: the app-only tool the Reader calls with the Handle of a calibre_show_book result for
// its header, sidebar and place (ADR-0051, ADR-0054): the cover as an image block, and the rest as a JSON
// resource in an Untrusted fence. Its text names the Book and holds no Book text.
import { Inject, Injectable } from "@nestjs/common";
import { Tool, type McpContext } from "@nestjs/mcp";
import { z } from "zod";
import { NONCE_SOURCE, type NonceSource } from "../app/ports/runtime.js";
import { READER_DATA, type ReaderDataError, type ReadReaderData } from "../app/reader-data.js";
import { fenceLongValues } from "../domain/book-text/long-value.js";
import { describeSharedError } from "../domain/diagnosis/shared-error.js";
import type { Toolset } from "../domain/kernel/toolset.js";
import { formatReaderData, type ReaderData } from "../domain/widget/reader-data.js";
import { describeInvalidReaderHandle, describeReaderFileChanged, readerFileUri } from "../domain/widget/reader-text.js";
import { fencedToolOk, type WrapBookText } from "./kit/fenced-result.js";
import { failedLibraryId, toolError } from "./kit/result.js";
import type { ResourceBlock, ToolResult } from "./kit/types.js";
import { APP_ONLY, imageOf } from "./kit/widgets.js";

const readerInput = z.object({
  handle: z.string().describe("The widget_handle a calibre_show_book result gives."),
});

const readerOutput = z.object({
  library_id: z.string(),
  book_id: z.number().int(),
  format: z.string(),
  title: z.string(),
  authors: z.array(z.string()),
  page_count: z.number().int().nullable(),
  total_size: z.number().int(),
  section_count: z.number().int(),
  has_cover: z.boolean(),
});

/** The Book under its wire names (ADR-0008, *Wire names*); a long title or author is fenced. */
function wireOf(data: ReaderData, wrap: WrapBookText): z.infer<typeof readerOutput> {
  const long = fenceLongValues(wrap);
  return {
    library_id: data.libraryId,
    book_id: data.book.id,
    format: data.format,
    title: long(data.book.title),
    authors: data.book.authors.map((author) => long(author)),
    page_count: data.pageCount,
    total_size: data.totalSize,
    section_count: data.sections.length,
    has_cover: data.cover !== null,
  };
}

/** What the view draws from: the section titles and the quote can be Book text, so all of it sits in the fence. */
function dataBlock(data: ReaderData, wrap: WrapBookText): ResourceBlock {
  const { libraryId, book, format, pageCount, pageStarts, totalSize, sections } = data;
  const drawn = {
    library_id: libraryId,
    book_id: book.id,
    page: data.page,
    offset: data.offset,
    section: data.section,
    section_index: data.sectionIndex,
    quote: data.quote,
    own_quote: data.ownQuote,
    offset_share: data.offsetShare,
    title: book.title,
    authors: book.authors,
    page_count: pageCount,
    page_starts: pageStarts,
    total_size: totalSize,
    sections,
  };
  const uri = `${readerFileUri({ libraryId, bookId: book.id, format })}/data`;
  return { type: "resource", resource: { uri, mimeType: "application/json", text: wrap(JSON.stringify(drawn)) } };
}

function describeError(error: ReaderDataError): string {
  if (error.code !== "invalid_handle") return describeSharedError(error);
  return "reason" in error ? describeReaderFileChanged() : describeInvalidReaderHandle();
}

/** `calibre_reader`: the header, Outline and opened place of the Book a Reader shows, for the Reader only. */
@Injectable()
export class ReaderTool {
  /** Listed only when CALIBRE_MCP_TOOLSETS turns this Toolset on (#178). */
  static readonly toolset: Toolset = "reader";

  // Explicit @Inject: the build does not emit decorator metadata (see AGENTS.md).
  constructor(
    @Inject(READER_DATA) private readonly run: ReadReaderData,
    @Inject(NONCE_SOURCE) private readonly nonces: NonceSource,
  ) {}

  @Tool({
    name: "calibre_reader",
    title: "Header and outline of a book in the reader",
    description:
      "Show the title, authors, cover and outline of the Book in the reader, for the reader drawn beside a book " +
      "I opened in the chat. Use it only from the reader, with that result's widget_handle. Not for a Book's " +
      "chapters: use calibre_get_book_outline instead. " +
      "A handle this server did not issue, or of a file that changed since, comes back as an invalid_handle error.",
    inputSchema: readerInput,
    outputSchema: readerOutput,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    _meta: APP_ONLY,
  })
  async reader(input: z.infer<typeof readerInput>, ctx: McpContext): Promise<ToolResult> {
    const found = await this.run({ handle: input.handle, signal: ctx.signal });
    if (!found.ok) {
      const facts = {
        libraryId: failedLibraryId(found.error),
        bookIds: "bookId" in found.error ? [found.error.bookId] : [],
      };
      return toolError(found.error.code, describeError(found.error), facts);
    }
    const { libraryId, book, cover } = found.value;
    return fencedToolOk(this.nonces, {
      text: (fence) =>
        formatReaderData(
          found.value,
          fenceLongValues((text) => fence.wrap(text)),
        ),
      data: found.value,
      fenceData: wireOf,
      blocks: (wrap) => [...(cover === null ? [] : [imageOf(cover)]), dataBlock(found.value, wrap)],
      facts: { libraryId, bookIds: [book.id] },
    });
  }
}
