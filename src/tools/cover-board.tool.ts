// calibre_cover_board: the app-only tool the Cover board Widget calls with the widget_handle of a
// calibre_find_books result (ADR-0012). It fetches those Books by id, in the order the model saw them,
// with their covers as image blocks served through this server, so nothing is searched again.
import { Inject, Injectable } from "@nestjs/common";
import { Tool } from "@nestjs/mcp";
import { z } from "zod";
import { COVER_BOARD, type CoverBoard } from "../app/cover-board.js";
import { describeWidgetError, formatCoverBoard } from "../domain/widget/widget-text.js";
import { failedLibraryId, toolError, toolOkWithImages } from "./kit/result.js";
import type { ToolResult } from "./kit/types.js";
import { APP_ONLY, imageOf } from "./kit/widgets.js";
import type { Toolset } from "../domain/kernel/toolset.js";

const coverBoardInput = z.object({
  handle: z.string().describe("The widget_handle a calibre_find_books result gives."),
});

const coverBoardOutput = z.object({
  library_id: z.string(),
  label: z.string().nullable(),
  books: z.array(
    z.object({
      book_id: z.number().int(),
      title: z.string(),
      authors: z.array(z.string()),
      link: z.string(),
      has_cover: z.boolean(),
    }),
  ),
});

/** `calibre_cover_board`: the Books and covers a Cover board's handle names, for the Widget only. */
@Injectable()
export class CoverBoardTool {
  /** Listed only when CALIBRE_MCP_TOOLSETS turns this Toolset on (#178). */
  static readonly toolset: Toolset = "core";

  // Explicit @Inject: the build does not emit decorator metadata (see AGENTS.md).
  constructor(@Inject(COVER_BOARD) private readonly run: CoverBoard) {}

  @Tool({
    name: "calibre_cover_board",
    title: "Cover board of a search",
    description:
      "Show the covers of the books a search listed, for the cover board drawn beside the result. " +
      "Use it only from the cover board, with the widget_handle of a calibre_find_books result, which already names every Book. " +
      "Not for searching: use calibre_find_books instead. A handle this server did not issue comes back as an invalid_handle error.",
    inputSchema: coverBoardInput,
    outputSchema: coverBoardOutput,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    _meta: APP_ONLY,
  })
  async coverBoard(input: z.infer<typeof coverBoardInput>): Promise<ToolResult> {
    const board = await this.run({ handle: input.handle });
    if (!board.ok) {
      return toolError(board.error.code, describeWidgetError(board.error), { libraryId: failedLibraryId(board.error) });
    }
    const { libraryId, label, books } = board.value;
    const wire = {
      library_id: libraryId,
      label,
      books: books.map((b) => ({
        book_id: b.id,
        title: b.title,
        authors: b.authors,
        link: b.link,
        has_cover: b.cover !== null,
      })),
    };
    return toolOkWithImages(formatCoverBoard(board.value), wire, {
      images: books.flatMap((b) => (b.cover === null ? [] : [imageOf(b.cover)])),
      facts: { libraryId, bookIds: books.map((b) => b.id) },
    });
  }
}
