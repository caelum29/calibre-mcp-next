// calibre_book_card: the app-only tool the Book card Widget calls with the Widget handle of a
// calibre_get_book result (ADR-0012): the Book's details, a download link per Format that never
// carries the login, its Comments as plain text, and its cover as an image block served through this server.
import { Inject, Injectable } from "@nestjs/common";
import { Tool } from "@nestjs/mcp";
import { z } from "zod";
import { BOOK_CARD, type BookCard } from "../app/book-card.js";
import { describeWidgetError, formatBookCard } from "../domain/widget/widget-text.js";
import { failedLibraryId, toolError, toolOkWithImages } from "./kit/result.js";
import type { ToolResult } from "./kit/types.js";
import { APP_ONLY, imageOf } from "./kit/widgets.js";
import type { Toolset } from "../domain/kernel/toolset.js";

const bookCardInput = z.object({
  handle: z.string().describe("The widget_handle a calibre_get_book result gives."),
});

const bookCardOutput = z.object({
  library_id: z.string(),
  link: z.string(),
  book: z.object({
    book_id: z.number(),
    title: z.string(),
    authors: z.array(z.string()),
    formats: z.array(z.string()),
    series: z.object({ name: z.string(), index: z.number() }).nullable(),
    tags: z.array(z.string()),
    rating: z.number().nullable(),
    publisher: z.string().nullable(),
    published: z.string().nullable(),
    languages: z.array(z.string()),
    identifiers: z.record(z.string(), z.string()),
    comments: z.string().nullable(),
  }),
  downloads: z.array(z.object({ format: z.string(), url: z.string() })),
  has_cover: z.boolean(),
});

/** `calibre_book_card`: one Book's details, downloads and cover, for the Book card Widget only. */
@Injectable()
export class BookCardTool {
  /** Listed only when CALIBRE_MCP_TOOLSETS turns this Toolset on (#178). */
  static readonly toolset: Toolset = "core";

  // Explicit @Inject: the build does not emit decorator metadata (see AGENTS.md).
  constructor(@Inject(BOOK_CARD) private readonly run: BookCard) {}

  @Tool({
    name: "calibre_book_card",
    title: "Book card of a book",
    description:
      "Show one book's details, cover and download links, for the book card drawn beside its details. " +
      "Use it only from the book card, with the widget_handle of a calibre_get_book result, which already gives every Field. " +
      "Not for looking a Book up: use " +
      "calibre_get_book instead. A handle this server did not issue comes back as an invalid_handle error.",
    inputSchema: bookCardInput,
    outputSchema: bookCardOutput,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    _meta: APP_ONLY,
  })
  async bookCard(input: z.infer<typeof bookCardInput>): Promise<ToolResult> {
    const card = await this.run({ handle: input.handle });
    if (!card.ok) {
      return toolError(card.error.code, describeWidgetError(card.error), { libraryId: failedLibraryId(card.error) });
    }
    const { details, downloads, comments, cover } = card.value;
    const { book } = details;
    return toolOkWithImages(
      formatBookCard(card.value),
      {
        library_id: details.libraryId,
        link: details.link,
        book: {
          book_id: book.id,
          title: book.title,
          authors: book.authors,
          formats: book.formats,
          series: book.series,
          tags: book.tags,
          rating: book.rating,
          publisher: book.publisher,
          published: book.published,
          languages: book.languages,
          identifiers: book.identifiers,
          comments: comments ?? null,
        },
        downloads: downloads.map(({ format, url }) => ({ format, url })),
        has_cover: cover !== null,
      },
      { images: cover === null ? [] : [imageOf(cover)], facts: { libraryId: details.libraryId, bookIds: [book.id] } },
    );
  }
}
