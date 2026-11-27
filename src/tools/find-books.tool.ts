// calibre_find_books: the Books a Calibre search expression matches in one Library, a page at a
// time, with the total; `limit: 0` gives the count alone. Searches metadata, not Book text.
// Always loaded (ADR-0008): finding a Book is the start of most tasks.
import { Inject, Injectable } from "@nestjs/common";
import { Tool } from "@nestjs/mcp";
import { z } from "zod";
import { FIND_BOOKS, type FindBooks, type FindBooksError } from "../app/find-books.js";
import { describeContentServerError } from "../domain/content-server/content-server-error.js";
import { describeInvalidCursor, formatFoundBooks } from "../domain/book/found-books.js";
import { decodeSearchCursor } from "../domain/book/search-cursor.js";
import { describeLibraryNotFound } from "../domain/library/library-choice.js";
import { limitParam } from "./kit/coerce.js";
import { failedLibraryId, toolError, toolOk } from "./kit/result.js";
import type { ToolResult } from "./kit/types.js";

const MAX_LIMIT = 50;
const DEFAULT_LIMIT = 20;

const findBooksInput = z.object({
  query: z
    .string()
    .optional()
    .describe(
      'Calibre search expression, sent to Calibre unchanged, e.g. tags:"python" and rating:>=4. ' +
        "Omit to match every Book. With a cursor, omit it or repeat the same one.",
    ),
  library: z
    .string()
    .optional()
    .describe("Library ID (or display name) from calibre_list_libraries. Omit for the default Library."),
  limit: limitParam(MAX_LIMIT, DEFAULT_LIMIT, 0).describe(
    `Books per page, up to ${MAX_LIMIT}; default ${DEFAULT_LIMIT}. 0 gives only how many Books match.`,
  ),
  cursor: z
    .string()
    .optional()
    .describe("The next cursor from the previous result, to get the next page of the same search."),
});

const findBooksOutput = z.object({
  libraryId: z.string(),
  query: z.string(),
  total: z.number().int(),
  offset: z.number().int(),
  books: z.array(z.object({ id: z.number().int(), title: z.string(), authors: z.array(z.string()) })),
  nextCursor: z.string().nullable(),
  hint: z.string().nullable(),
});

function describeError(error: FindBooksError): string {
  switch (error.code) {
    case "library_not_found":
      return describeLibraryNotFound(error);
    case "invalid_cursor":
      return describeInvalidCursor(error);
    default:
      return describeContentServerError(error);
  }
}

/** `calibre_find_books`: a page of the Books a Calibre search expression matches in one Library. */
@Injectable()
export class FindBooksTool {
  // Explicit @Inject: the build does not emit decorator metadata (see AGENTS.md).
  constructor(@Inject(FIND_BOOKS) private readonly run: FindBooks) {}

  @Tool({
    name: "calibre_find_books",
    title: "Find Calibre books",
    description:
      "Find books in my Calibre library by title, author, tag, series or any Calibre search expression. " +
      "Gives each matching Book's id, title and authors, a page at a time, and how many match in all; " +
      'limit 0 gives only the count ("how many books by…"). The query is Calibre\'s own search language ' +
      '(title:, authors:, tags:, series:"=Exact", rating:>=4, and/or/not) and goes to Calibre unchanged. ' +
      "When more Books match than fit on a page, the result ends with a cursor: pass it back for the next page. " +
      "Searches metadata only, not the words inside a Book's text. Not for choosing a Library or seeing how " +
      "many Books each one holds: use calibre_list_libraries instead. An expression Calibre cannot parse, or " +
      "an unknown Library, comes back as an error that says what to fix.",
    inputSchema: findBooksInput,
    outputSchema: findBooksOutput,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    _meta: { "anthropic/alwaysLoad": true },
  })
  async findBooks(input: z.infer<typeof findBooksInput>): Promise<ToolResult> {
    const found = await this.run(input);
    if (!found.ok) {
      // A next-page call names its Library through its Cursor even when the call fails.
      const cursorLibrary = input.cursor === undefined ? undefined : decodeSearchCursor(input.cursor)?.libraryId;
      const facts = { libraryId: failedLibraryId(found.error, cursorLibrary) };
      return toolError(found.error.code, describeError(found.error), facts);
    }
    const { libraryId, books } = found.value;
    return toolOk(formatFoundBooks(found.value, input.limit), found.value, {
      libraryId,
      bookIds: books.map((b) => b.id),
    });
  }
}
