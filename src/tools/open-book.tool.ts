// calibre_open_book: the app-only tool behind the Widgets' Open button (#24, ported from calibre-mcp):
// it opens a Book in the local Calibre viewer through its calibre:// link. It changes no Library,
// so it sits outside the Write gate; only a Widget calls it.
import { Inject, Injectable } from "@nestjs/common";
import { Tool } from "@nestjs/mcp";
import { z } from "zod";
import { OPEN_IN_VIEWER, type OpenInViewer, type OpenInViewerError } from "../app/open-in-viewer.js";
import { describeSharedError } from "../domain/diagnosis/shared-error.js";
import { describeFormatNotFound, describeViewerUnavailable, formatOpenedBook } from "../domain/widget/widget-text.js";
import { bookIdParam, namedBookIds } from "./kit/book-id.js";
import { failedLibraryId, toolError, toolOk } from "./kit/result.js";
import type { ToolResult } from "./kit/types.js";
import { APP_ONLY } from "./kit/widgets.js";
import type { Toolset } from "../domain/kernel/toolset.js";

const openBookInput = z.object({
  book_id: bookIdParam("The Book's book_id."),
  library_id: z.string().optional().describe("Library ID from the Widget's data. Omit for the default Library."),
  format: z.string().optional().describe("The Format to open (EPUB, PDF, …). Omit for the Book's first."),
});

const openBookOutput = z.object({
  library_id: z.string(),
  book_id: z.number().int(),
  format: z.string(),
  url: z.string(),
});

function describeError(error: OpenInViewerError): string {
  switch (error.code) {
    case "format_not_found":
      return describeFormatNotFound(error);
    case "viewer_unavailable":
      return describeViewerUnavailable(error);
    default:
      return describeSharedError(error);
  }
}

/** `calibre_open_book`: opens one Book in the local Calibre viewer, for the Widgets' Open button only. */
@Injectable()
export class OpenBookTool {
  /** Listed only when CALIBRE_MCP_TOOLSETS turns this Toolset on (#178). */
  static readonly toolset: Toolset = "core";

  // Explicit @Inject: the build does not emit decorator metadata (see AGENTS.md).
  constructor(@Inject(OPEN_IN_VIEWER) private readonly run: OpenInViewer) {}

  @Tool({
    name: "calibre_open_book",
    title: "Open a book in the Calibre viewer",
    description:
      "Open one of my books in the Calibre viewer on this computer, for the Open button of the cover board and book card. " +
      "Use it only from those widgets. Not for showing a Book's details: use calibre_get_book instead. " +
      "A computer without Calibre comes back as a viewer_unavailable error.",
    inputSchema: openBookInput,
    outputSchema: openBookOutput,
    // launching a window twice opens it twice, so not idempotent; it changes no Library
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    _meta: APP_ONLY,
  })
  async openBook(input: z.infer<typeof openBookInput>): Promise<ToolResult> {
    const opened = await this.run({ bookId: input.book_id, library: input.library_id, format: input.format });
    if (!opened.ok) {
      const facts = { libraryId: failedLibraryId(opened.error), bookIds: namedBookIds(input.book_id) };
      return toolError(opened.error.code, describeError(opened.error), facts);
    }
    const { libraryId, bookId, format, url } = opened.value;
    return toolOk(
      formatOpenedBook(opened.value),
      { library_id: libraryId, book_id: bookId, format, url },
      {
        libraryId,
        bookIds: [bookId],
      },
    );
  }
}
