// calibre_find_books: the Books a Calibre search expression matches in one Library, a page at a
// time, with the total; `limit: 0` gives the count alone. Searches metadata, not Book text.
// Always loaded (ADR-0008): finding a Book is the start of most tasks.
import { Inject, Injectable } from "@nestjs/common";
import { Tool } from "@nestjs/mcp";
import { z } from "zod";
import { FIND_BOOKS, type FindBooks, type FindBooksError } from "../app/find-books.js";
import { ISSUE_WIDGET_HANDLE, type IssueWidgetHandle } from "../app/issue-widget-handle.js";
import { NONCE_SOURCE, type NonceSource } from "../app/ports/runtime.js";
import {
  FOUND_BOOKS_LIMIT,
  describeInvalidCursor,
  foundFields,
  foundSortKey,
  type FoundBook,
  type FoundBooks,
  type IncludedFieldShow,
} from "../domain/book/found-books.js";
import {
  COMMENTS_CHARS_PARAM,
  describeInvalidCommentsChars,
  type InvalidCommentsChars,
} from "../domain/book/comments-chars.js";
import { describeInvalidInclude, MAX_INCLUDED_FIELDS, type InvalidInclude } from "../domain/book/include.js";
import { describeInvalidSort, MAX_SORT_FIELDS, type InvalidSort } from "../domain/book/sort.js";
import { fenceLongValues, LONG_VALUE_CLAUSE } from "../domain/book-text/long-value.js";
import { describeSharedError } from "../domain/diagnosis/shared-error.js";
import { formatFoundBooksWithHandle } from "../domain/widget/widget-text.js";
import { CoercedInt, limitParam } from "./kit/coerce.js";
import { fencedToolOk, type WrapBookText } from "./kit/fenced-result.js";
import { failedLibraryId, toolError } from "./kit/result.js";
import type { ToolResult } from "./kit/types.js";
import { COVER_BOARD_URI, drawnWith, offeredHandle } from "./kit/widgets.js";
import type { Toolset } from "../domain/kernel/toolset.js";

const findBooksInput = z.object({
  query: z
    .string()
    .optional()
    .describe(
      'Calibre search expression, e.g. tags:"python" and rating:>=4, or an ISBN (alone or as isbn:…), ' +
        "which matches as ISBN-10 and ISBN-13. Omit to match every Book. With a cursor, omit it or repeat the same one.",
    ),
  library_id: z
    .string()
    .optional()
    .describe("Library ID (or display name) from calibre_list_libraries. Omit for the default Library."),
  sort: z
    .string()
    .optional()
    .describe(
      `Calibre lookup names as the query writes them, comma-separated, a leading - for descending, at most ${MAX_SORT_FIELDS}: ` +
        '"-pubdate" (newest published first), "-rating", "series,-rating", "#shelf,title". Shortcuts: "title" (default), ' +
        '"newest" (the Books added last first). Each Book shows its value. With a cursor, omit it or repeat it.',
    ),
  include: z
    .string()
    .optional()
    .describe(
      `Up to ${MAX_INCLUDED_FIELDS} Fields to show on each Book, comma-separated as in sort: series, rating, pubdate, timestamp, ` +
        "last_modified, publisher, tags, languages, comments. With a cursor, omit it or repeat it.",
    ),
  comments_chars: CoercedInt().optional().describe(COMMENTS_CHARS_PARAM),
  limit: limitParam(FOUND_BOOKS_LIMIT, {
    before: "Books per page",
    after: "0 gives only how many Books match.",
  }),
  cursor: z
    .string()
    .optional()
    .describe("The next_cursor from the previous result, to get the next page of the same search."),
});

const findBooksOutput = z.object({
  library_id: z.string(),
  query: z.string(),
  total: z.number().int(),
  sort: z.string(),
  offset: z.number().int(),
  books: z.array(
    z.object({
      book_id: z.number().int(),
      title: z.string(),
      authors: z.array(z.string()),
      sort_key: z.string().nullable(),
      fields: z.record(z.string(), z.string()).optional(),
    }),
  ),
  next_cursor: z.string().nullable(),
  hints: z.array(z.string()),
  sent_query: z.string().nullable(),
  widget_handle: z.string().nullable(),
});

type FindBooksInput = z.infer<typeof findBooksInput>;

type BookWire = Omit<z.infer<typeof findBooksOutput>["books"][number], "fields"> & { fields?: Record<string, string> };

type FindBooksWire = Omit<z.infer<typeof findBooksOutput>, "books"> & { books: BookWire[] };

/** A Book under its wire names, with the value its page is sorted by and its Fields, as its text line shows them (#391, #677). */
function bookWire(book: FoundBook, page: FoundBooks, show: IncludedFieldShow): BookWire {
  const long = show.fenceLong;
  const fields = foundFields(book, page, show);
  return {
    book_id: book.id,
    title: long(book.title),
    authors: book.authors.map((author) => long(author)),
    sort_key: foundSortKey(book, page.sort, long),
    ...(fields !== null && { fields }),
  };
}

/** The page under its wire names (ADR-0008, *Wire names*), with the Cover board's handle when it lists Books. */
function wireOf(found: FoundBooks, widgetHandle: string | null, wrap: WrapBookText): FindBooksWire {
  // Comments are Book text whatever their length: the excerpt is fenced, as in the text's block (#680)
  const show = { fenceLong: fenceLongValues(wrap), comments: wrap };
  return {
    library_id: found.libraryId,
    query: found.query,
    total: found.total,
    sort: found.sort,
    offset: found.offset,
    books: found.books.map((book) => bookWire(book, found, show)),
    next_cursor: found.nextCursor,
    hints: found.hints,
    sent_query: found.sentQuery,
    widget_handle: widgetHandle,
  };
}

function describeInvalidInput(error: InvalidSort | InvalidInclude | InvalidCommentsChars, withCursor: boolean): string {
  switch (error.reason) {
    case "comments_chars_range":
    case "comments_chars_without_comments":
    case "comments_chars_budget":
      return describeInvalidCommentsChars(error, withCursor);
    default:
      return "include" in error ? describeInvalidInclude(error) : describeInvalidSort(error);
  }
}

function describeError(error: FindBooksError, input: FindBooksInput): string {
  switch (error.code) {
    case "invalid_cursor":
      return describeInvalidCursor(error);
    case "invalid_input":
      return describeInvalidInput(error, input.cursor !== undefined);
    default:
      return describeSharedError(error);
  }
}

/** `calibre_find_books`: a page of the Books a Calibre search expression matches in one Library. */
@Injectable()
export class FindBooksTool {
  /** Listed only when CALIBRE_MCP_TOOLSETS turns this Toolset on (#178). */
  static readonly toolset: Toolset = "core";

  // Explicit @Inject: the build does not emit decorator metadata (see AGENTS.md).
  constructor(
    @Inject(FIND_BOOKS) private readonly run: FindBooks,
    @Inject(ISSUE_WIDGET_HANDLE) private readonly handles: IssueWidgetHandle,
    @Inject(NONCE_SOURCE) private readonly nonces: NonceSource,
  ) {}

  @Tool({
    name: "calibre_find_books",
    title: "Find Calibre books",
    description:
      "Find books in my Calibre library by title, author, tag, series or any Calibre search expression. " +
      "Gives each Book's book_id, title and authors, a page at a time, and how many match in all; " +
      'limit 0 gives only the count ("how many books by…"). The query is Calibre\'s search language ' +
      '(title:, authors:, tags:, series:"=Exact", rating:>=4, and/or/not). An ISBN, alone or as isbn:…, matches ' +
      "as ISBN-10 and ISBN-13. " +
      'search:"=Name" scopes to a Saved search, vl:"Name" to a Virtual library. ' +
      'sort orders by Calibre Fields ("-pubdate", "-rating") or "newest" (added last). ' +
      `include shows up to ${MAX_INCLUDED_FIELDS} Fields on each Book ("rating,tags"). ` +
      "When more match, a page ends with a cursor. " +
      `${LONG_VALUE_CLAUSE} ` +
      "Searches metadata, not a Book's text. Not for which tags, authors or series I have: use " +
      "calibre_list_category_items instead; my highlights: calibre_search_annotations; my Notes on authors, " +
      "series, tags: calibre_search_notes; bad or missing ISBNs: calibre_check_metadata; " +
      "Book counts per Library: calibre_list_libraries; duplicates or another copy of a Book: calibre_find_duplicates. " +
      "A bad expression or unknown Library is an error that says what to fix.",
    inputSchema: findBooksInput,
    outputSchema: findBooksOutput,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    _meta: { "anthropic/alwaysLoad": true, ...drawnWith(COVER_BOARD_URI) },
  })
  async findBooks(input: FindBooksInput): Promise<ToolResult> {
    const found = await this.run({
      query: input.query,
      sort: input.sort,
      include: input.include,
      commentsChars: input.comments_chars,
      library: input.library_id,
      limit: input.limit,
      cursor: input.cursor,
    });
    if (!found.ok) {
      const facts = { libraryId: failedLibraryId(found.error) };
      return toolError(found.error.code, describeError(found.error, input), facts);
    }
    const { libraryId, books, query } = found.value;
    const bookIds = books.map((b) => b.id);
    // The Cover board shows the page the model saw; a page with no Books has nothing to draw.
    const handle =
      bookIds.length > 0 ? offeredHandle(this.handles({ libraryId, bookIds, label: query || undefined })) : null;
    return fencedToolOk(this.nonces, {
      text: (fence) =>
        formatFoundBooksWithHandle(found.value, input.limit, {
          handle,
          fence,
          includePassed: input.include !== undefined,
        }),
      data: found.value,
      fenceData: (page, wrap) => wireOf(page, handle, wrap),
      facts: { libraryId, bookIds },
    });
  }
}
