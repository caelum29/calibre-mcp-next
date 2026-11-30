// calibre_update_book: set the Fields of one Book in one call, the first Write tool (#32). Listed
// only with the Write gate on (ADR-0009). It writes without a Confirmation: it changes one Book,
// and the diff shows exactly what it overwrote (ADR-0003). Comments are left out, as get_book does.
import { Inject, Injectable } from "@nestjs/common";
import { Tool } from "@nestjs/mcp";
import { z } from "zod";
import { UPDATE_BOOK, type UpdateBook, type UpdateBookError } from "../app/update-book.js";
import { describeSharedError } from "../domain/diagnosis/shared-error.js";
import {
  describeInvalidInput,
  formatBookUpdate,
  type BookUpdate,
  type FieldEdits,
} from "../domain/write/book-update.js";
import { CoercedInt, CoercedNumber, jsonArray, jsonRecord } from "./kit/coerce.js";
import { failedLibraryId, toolError, toolOk } from "./kit/result.js";
import type { ToolResult } from "./kit/types.js";

const nameList = (what: string) => jsonArray(z.string().min(1)).optional().describe(what);

const updateBookInput = z.object({
  book_id: CoercedInt().describe("The Book's book_id, as calibre_find_books or calibre_get_book gives it (42)."),
  library_id: z
    .string()
    .optional()
    .describe(
      "Library ID (or display name) from calibre_list_libraries. Required when the Content Server serves more than one Library.",
    ),
  title: z.string().min(1).optional().describe("New title."),
  authors: nameList("All authors, in order; replaces the list."),
  tags: nameList("All tags; replaces the list, so include the ones to keep."),
  series: z.string().optional().describe('Series name; "" removes the Book from its series.'),
  series_index: CoercedNumber().optional().describe("Position in the series (1, 2.5)."),
  rating: CoercedNumber()
    .pipe(z.number().min(0).max(5))
    .optional()
    .describe("Stars, 0 to 5 in half steps; 0 clears it."),
  publisher: z.string().optional().describe('Publisher; "" clears it.'),
  pubdate: z
    .string()
    .optional()
    .describe(
      'Publication date, 2020-05-17; a bare year (2020) or year-month (2020-05) means its first day. "" clears it.',
    ),
  languages: nameList("All languages, as names or ISO codes (eng, ukr); replaces the list."),
  identifiers: jsonRecord(z.string().min(1).nullable())
    .optional()
    .describe(
      'By scheme, merged into the Book\'s identifiers: {"isbn": "9780132350884"} sets one, null removes one, unlisted ones stay.',
    ),
  custom_fields: jsonRecord(z.union([z.string(), z.number(), z.boolean(), z.array(z.string()), z.null()]))
    .optional()
    .describe(
      'Custom columns by lookup name with its # ({"#shelf": "Desk"}), as calibre_get_book lists them; null clears one.',
    ),
});

const fieldValue = z.union([
  z.string(),
  z.number(),
  z.boolean(),
  z.null(),
  z.array(z.string()),
  z.record(z.string(), z.string()),
]);

const updateBookOutput = z.object({
  library_id: z.string(),
  book_id: z.number(),
  title: z.string(),
  changed: z.array(z.object({ field: z.string(), before: fieldValue, after: fieldValue })),
  confirmed_by_reread: z.boolean(),
});

type UpdateBookInput = z.infer<typeof updateBookInput>;

/** The Field edits a call's parameters name, camelCase for the use-case (ADR-0008, *Wire names*). */
function editsOf(input: UpdateBookInput): FieldEdits {
  return {
    title: input.title,
    authors: input.authors,
    tags: input.tags,
    series: input.series,
    seriesIndex: input.series_index,
    rating: input.rating,
    publisher: input.publisher,
    pubdate: input.pubdate,
    languages: input.languages,
    identifiers: input.identifiers,
    customFields: input.custom_fields,
  };
}

// A diff value is any stored JSON value; the schema names the shapes Calibre stores.
type UpdateWire = Omit<z.infer<typeof updateBookOutput>, "changed"> & { changed: BookUpdate["changed"] };

/** The update under its wire names; `changed[].field` is data, the Field's wire name already. */
function wireOf(update: BookUpdate): UpdateWire {
  return {
    library_id: update.libraryId,
    book_id: update.bookId,
    title: update.title,
    changed: update.changed.map((diff) => ({ field: diff.field, before: diff.before, after: diff.after })),
    confirmed_by_reread: update.confirmedByReRead,
  };
}

/** `calibre_update_book`: set Fields of one Book, reporting only the Fields that changed. */
@Injectable()
export class UpdateBookTool {
  // Explicit @Inject: the build does not emit decorator metadata (see AGENTS.md).
  constructor(@Inject(UPDATE_BOOK) private readonly run: UpdateBook) {}

  @Tool({
    name: "calibre_update_book",
    title: "Update Calibre book metadata",
    description:
      "Change the metadata of one book in my Calibre library: title, authors, tags, series, rating, publisher, " +
      "publication date, languages, identifiers such as ISBN, or custom columns, several in one call. Use it when " +
      "the user asks to fix or fill in a Book's Fields. A Field you pass replaces its whole value (send every tag " +
      "to keep); identifiers merge by scheme instead. Fields you leave out stay as they are. The result lists each " +
      "Field that changed, before and after. Find the Book's book_id with calibre_find_books first. Not for reading a " +
      "Book's Fields: use calibre_get_book instead. A write Calibre refuses, or whose answer was lost and not " +
      "confirmed by a read, comes back as an error that says what to check.",
    inputSchema: updateBookInput,
    outputSchema: updateBookOutput,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  })
  async updateBook(input: UpdateBookInput): Promise<ToolResult> {
    const id = input.book_id;
    const updated = await this.run({ id, library: input.library_id, fields: editsOf(input) });
    if (!updated.ok) {
      const facts = { libraryId: failedLibraryId(updated.error), bookIds: [id] };
      return toolError(updated.error.code, describeUpdateError(updated.error), facts);
    }
    const { libraryId, bookId } = updated.value;
    return toolOk(formatBookUpdate(updated.value), wireOf(updated.value), { libraryId, bookIds: [bookId] });
  }
}

function describeUpdateError(error: UpdateBookError): string {
  return error.code === "invalid_input" ? describeInvalidInput(error) : describeSharedError(error);
}
