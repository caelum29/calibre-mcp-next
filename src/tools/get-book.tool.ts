// calibre_get_book: every Field and Format of one Book, by its id or uuid, with a link to the
// Book in Calibre's web UI. Always loaded (ADR-0008): after finding a Book, its details are the
// next step of most tasks. Comments and long-text columns are left out (see bookFields).
import { Inject, Injectable } from "@nestjs/common";
import { Tool } from "@nestjs/mcp";
import { z } from "zod";
import { GET_BOOK, type GetBook, type GetBookError } from "../app/get-book.js";
import { describeBookNotFound, formatBookDetails } from "../domain/book/book-details.js";
import { parseBookRef } from "../domain/book/book-ref.js";
import { describeContentServerError } from "../domain/content-server/content-server-error.js";
import { describeLibraryNotFound } from "../domain/library/library-choice.js";
import { CoercedInt } from "./kit/coerce.js";
import { failedLibraryId, toolError, toolOk } from "./kit/result.js";
import type { ToolResult } from "./kit/types.js";

const getBookInput = z.object({
  id: z
    .union([CoercedInt(), z.string().min(1)])
    .describe("The Book's id, as calibre_find_books gives it (42). Its uuid works too, bare or as uuid:…"),
  library: z
    .string()
    .optional()
    .describe("Library ID (or display name) from calibre_list_libraries. Omit for the default Library."),
});

const fieldValue = z.union([z.string(), z.number(), z.boolean(), z.array(z.string()), z.null()]);

const getBookOutput = z.object({
  libraryId: z.string(),
  link: z.string(),
  book: z.object({
    // Not .int(): its safe-integer bounds would push the schema over the ADR-0010 budget.
    id: z.number(),
    uuid: z.string(),
    title: z.string(),
    authors: z.array(z.string()),
    formats: z.array(z.string()),
    series: z.object({ name: z.string(), index: z.number() }).nullable(),
    tags: z.array(z.string()),
    rating: z.number().nullable(),
    identifiers: z.record(z.string(), z.string()),
    languages: z.array(z.string()),
    publisher: z.string().nullable(),
    published: z.string().nullable(),
    lastModified: z.string(),
    customFields: z.array(z.object({ key: z.string(), name: z.string(), value: fieldValue })),
  }),
});

function describeError(error: GetBookError): string {
  switch (error.code) {
    case "book_not_found":
      return describeBookNotFound(error);
    case "library_not_found":
      return describeLibraryNotFound(error);
    default:
      return describeContentServerError(error);
  }
}

/** `calibre_get_book`: every Field and Format of one Book, by id or uuid. */
@Injectable()
export class GetBookTool {
  // Explicit @Inject: the build does not emit decorator metadata (see AGENTS.md).
  constructor(@Inject(GET_BOOK) private readonly run: GetBook) {}

  @Tool({
    name: "calibre_get_book",
    title: "Get Calibre book details",
    description:
      "Show the details of one book in my Calibre library: authors, series, tags, rating, publisher, " +
      "identifiers such as ISBN, custom columns and which formats (EPUB, PDF, …) it has. Use it when you " +
      "know the Book's id, from calibre_find_books or from the user, or its uuid. Empty Fields show a dash. " +
      "The result ends with a link that opens the Book in Calibre's web UI, for the user to check. " +
      "Not for finding a Book by title or author: use calibre_find_books instead. An id the Library has no " +
      "Book for comes back as a book_not_found error that says how to find the right id.",
    inputSchema: getBookInput,
    outputSchema: getBookOutput,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    _meta: { "anthropic/alwaysLoad": true },
  })
  async getBook(input: z.infer<typeof getBookInput>): Promise<ToolResult> {
    const found = await this.run(input);
    if (!found.ok) {
      // A uuid that matched no Book names no Book id.
      const ref = parseBookRef(input.id);
      const facts = { libraryId: failedLibraryId(found.error), bookIds: ref?.kind === "id" ? [ref.id] : [] };
      return toolError(found.error.code, describeError(found.error), facts);
    }
    const { libraryId, book } = found.value;
    return toolOk(formatBookDetails(found.value), found.value, { libraryId, bookIds: [book.id] });
  }
}
