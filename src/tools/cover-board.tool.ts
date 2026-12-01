// calibre_cover_board: the app-only tool the Cover board Widget calls with the Widget handle of a
// calibre_find_books result (ADR-0012). It fetches those Books by id, in the order the model saw them,
// with their covers as image blocks served through this server, so nothing is searched again.
import { Inject, Injectable } from "@nestjs/common";
import { Tool } from "@nestjs/mcp";
import { z } from "zod";
import { COVER_BOARD, type CoverBoard, type CoverBoardError, type CoverBoardOf } from "../app/cover-board.js";
import { describeSharedError } from "../domain/diagnosis/shared-error.js";
import { formatCoverBoard } from "../domain/widget/widget-text.js";
import { describeInvalidHandle } from "../domain/widget/widget-text.js";
import { failedLibraryId, toolError, toolOkWithImages } from "./kit/result.js";
import type { ToolResult } from "./kit/types.js";
import { APP_ONLY, imageOf } from "./kit/widgets.js";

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

function describeError(error: CoverBoardError): string {
  return error.code === "invalid_handle" ? describeInvalidHandle(error) : describeSharedError(error);
}

const boardLines = (board: CoverBoard) =>
  board.books.map(({ cover, ...book }) => ({ ...book, hasCover: cover !== null }));

/** `calibre_cover_board`: the Books and covers a Cover board's handle names, for the Widget only. */
@Injectable()
export class CoverBoardTool {
  // Explicit @Inject: the build does not emit decorator metadata (see AGENTS.md).
  constructor(@Inject(COVER_BOARD) private readonly run: CoverBoardOf) {}

  @Tool({
    name: "calibre_cover_board",
    title: "Cover board of a search",
    description:
      "Show the covers of the books a search listed, for the cover board drawn beside the result. " +
      "Use it only from the cover board, with the widget_handle of a calibre_find_books result, which already names every Book. Not for searching: use " +
      "calibre_find_books instead. A handle this server did not issue comes back as an invalid_handle error.",
    inputSchema: coverBoardInput,
    outputSchema: coverBoardOutput,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    _meta: APP_ONLY,
  })
  async coverBoard(input: z.infer<typeof coverBoardInput>): Promise<ToolResult> {
    const board = await this.run({ handle: input.handle });
    if (!board.ok) {
      const libraryId = board.error.code === "invalid_handle" ? undefined : failedLibraryId(board.error);
      return toolError(board.error.code, describeError(board.error), { libraryId });
    }
    const { libraryId, label, books } = board.value;
    const lines = boardLines(board.value);
    return toolOkWithImages(
      formatCoverBoard({ libraryId, label, books: lines }),
      {
        library_id: libraryId,
        label,
        books: lines.map((b) => ({
          book_id: b.id,
          title: b.title,
          authors: b.authors,
          link: b.link,
          has_cover: b.hasCover,
        })),
      },
      {
        images: books.flatMap((b) => (b.cover === null ? [] : [imageOf(b.cover)])),
        facts: { libraryId, bookIds: books.map((b) => b.id) },
      },
    );
  }
}
