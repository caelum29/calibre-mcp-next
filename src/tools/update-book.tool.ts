// calibre_update_book: set the Fields of one Book in one call, the first Write tool (#32). Listed
// only with the Write gate on (ADR-0009). It writes without a Confirmation: it changes one Book,
// and the diff shows exactly what it overwrote (ADR-0003). Comments are written as sanitised HTML, and
// what the sanitiser removed is named; the Comments the write replaced come back fenced, with the
// markup they lost (ADR-0049). A custom column of datatype comments reports the same, per column (#517).
import { Inject, Injectable } from "@nestjs/common";
import { Tool } from "@nestjs/mcp";
import { z } from "zod";
import { NONCE_SOURCE, type NonceSource } from "../app/ports/runtime.js";
import { UPDATE_BOOK, type UpdateBook, type UpdateBookError } from "../app/update-book.js";
import { fenceLongValues, LONG_VALUE_CLAUSE } from "../domain/book-text/long-value.js";
import { describeSharedError } from "../domain/diagnosis/shared-error.js";
import { describeInvalidInput, formatBookUpdate, type BookUpdate } from "../domain/write/book-update.js";
import { isLongTextDiff, longTextDiffShown } from "../domain/write/comments-diff.js";
import { KEPT_MARKUP_CLAUSE } from "../domain/write/comments-html.js";
import { shortDiffShown } from "../domain/write/update-fence.js";
import { describeFieldRefusal, isFieldRefusal } from "../domain/write/field-edit-rules.js";
import { bookIdParam, namedBookIds } from "./kit/book-id.js";
import { ClearableString } from "./kit/coerce.js";
import { FIELD_PARAMS, fieldEditsOf, SHARED_FIELD_TEXT } from "./kit/field-params.js";
import { fencedToolOk, type WrapBookText } from "./kit/fenced-result.js";
import { failedLibraryId, toolError } from "./kit/result.js";
import type { ToolResult } from "./kit/types.js";
import type { Toolset } from "../domain/kernel/toolset.js";

const updateBookInput = z.object({
  book_id: bookIdParam("The Book's book_id, as calibre_find_books or calibre_get_book gives it (42)."),
  library_id: z
    .string()
    .optional()
    .describe(
      "Library ID (or display name) from calibre_list_libraries. Required when the Content Server serves more than one Library.",
    ),
  title: FIELD_PARAMS.title.describe("New title."),
  authors: FIELD_PARAMS.authors.describe("All authors, in order, one per entry (no &); replaces the list."),
  // here only, not in FIELD_PARAMS: one author sort for many Books is rarely right (#524)
  author_sort: ClearableString()
    .optional()
    .describe(
      'Author sort, replacing the stored one ("Doe, Jane & Roe, John"); "" clears it. New authors compute it again unless the call sets it too.',
    ),
  tags: FIELD_PARAMS.tags.describe(
    "All tags, no comma inside one; replaces the list, so include the ones to keep. [] clears them.",
  ),
  series: FIELD_PARAMS.series.describe(SHARED_FIELD_TEXT.series),
  series_index: FIELD_PARAMS.series_index.describe("Position in the series (1, 2.5)."),
  rating: FIELD_PARAMS.rating.describe(SHARED_FIELD_TEXT.rating),
  publisher: FIELD_PARAMS.publisher.describe(SHARED_FIELD_TEXT.publisher),
  pubdate: FIELD_PARAMS.pubdate.describe(SHARED_FIELD_TEXT.pubdate),
  languages: FIELD_PARAMS.languages.describe(SHARED_FIELD_TEXT.languages),
  identifiers: FIELD_PARAMS.identifiers.describe(
    'By scheme, merged into the Book\'s identifiers: {"isbn": "9780132350884"} sets one, null removes one, unlisted ones stay.',
  ),
  custom_fields: FIELD_PARAMS.custom_fields.describe(SHARED_FIELD_TEXT.custom_fields),
  comments: FIELD_PARAMS.comments.describe(
    `The description (Comments) as HTML, replacing it whole; plain text lines become paragraphs. ${KEPT_MARKUP_CLAUSE}. Read them whole with calibre_get_book full_comments=true first. "" clears them.`,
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
  // what the sanitiser removed from comments; absent when it removed nothing
  comments_removed: z.array(z.string()).optional(),
  // elements the old Comments held and the new ones lack; absent when the write lost none
  lost_markup: z.array(z.string()).optional(),
  // the same two, per custom long-text column; absent when no column has either
  comments_columns: z
    .array(
      z.object({
        field: z.string(),
        removed: z.array(z.string()).optional(),
        lost_markup: z.array(z.string()).optional(),
      }),
    )
    .optional(),
  confirmed_by_reread: z.boolean(),
});

type UpdateBookInput = z.infer<typeof updateBookInput>;

// A diff value is any stored JSON value; the schema names the shapes Calibre stores.
type UpdateWire = Omit<
  z.infer<typeof updateBookOutput>,
  "changed" | "comments_removed" | "lost_markup" | "comments_columns"
> & {
  changed: BookUpdate["changed"];
  comments_removed?: string[];
  lost_markup?: string[];
  comments_columns?: ColumnWire[];
};

type ColumnWire = { field: string; removed?: string[]; lost_markup?: string[] };

/** The comments columns the write dropped something from, under their wire names. */
function columnsWireOf(update: BookUpdate): ColumnWire[] {
  return (update.commentsColumns ?? []).flatMap(({ field, removed, lostMarkup }) =>
    removed || lostMarkup
      ? [{ field, ...(removed && { removed }), ...(lostMarkup && { lost_markup: lostMarkup }) }]
      : [],
  );
}

/** The update under its wire names; `changed[].field` is data, the Field's wire name already. */
function wireOf(update: BookUpdate, wrap: WrapBookText): UpdateWire {
  const columns = columnsWireOf(update);
  const fenceLong = fenceLongValues(wrap);
  return {
    library_id: update.libraryId,
    book_id: update.bookId,
    title: fenceLong(update.title),
    changed: update.changed.map((diff) =>
      isLongTextDiff(update, diff) ? longTextDiffShown(update, diff, wrap) : shortDiffShown(update, diff, fenceLong),
    ),
    ...(update.commentsRemoved && { comments_removed: update.commentsRemoved }),
    ...(update.lostMarkup && { lost_markup: update.lostMarkup }),
    ...(columns.length > 0 && { comments_columns: columns }),
    confirmed_by_reread: update.confirmedByReRead,
  };
}

/** `calibre_update_book`: set Fields of one Book, reporting only the Fields that changed. */
@Injectable()
export class UpdateBookTool {
  /** Listed only when CALIBRE_MCP_TOOLSETS turns this Toolset on (#178). */
  static readonly toolset: Toolset = "write";

  // Explicit @Inject: the build does not emit decorator metadata (see AGENTS.md).
  constructor(
    @Inject(UPDATE_BOOK) private readonly run: UpdateBook,
    @Inject(NONCE_SOURCE) private readonly nonces: NonceSource,
  ) {}

  @Tool({
    name: "calibre_update_book",
    title: "Update Calibre book metadata",
    description:
      "Change the metadata of one book in my Calibre library: title, authors, tags, series, rating, publisher, " +
      "publication date, languages, identifiers such as ISBN, or custom columns, several in one call. Use it when " +
      "the user asks to fix or fill in a Book's Fields. A Field you pass replaces its whole value (send every tag " +
      "to keep); identifiers merge by scheme instead. Comments and HTML long-text columns take sanitised HTML. A value the Library holds keeps its Library spelling. Fields " +
      "you leave out stay as they are. The result lists each Field that changed, before and after. Find the Book's " +
      "book_id with calibre_find_books first. Not for reading a Book's Fields: use calibre_get_book instead. A write " +
      "Calibre refuses, or whose answer was lost and not confirmed by a read, comes back as an error that says what " +
      "to check. " +
      LONG_VALUE_CLAUSE,
    inputSchema: updateBookInput,
    outputSchema: updateBookOutput,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  })
  async updateBook(input: UpdateBookInput): Promise<ToolResult> {
    const id = input.book_id;
    const fields = { ...fieldEditsOf(input), authorSort: input.author_sort };
    const updated = await this.run({ id, library: input.library_id, fields });
    if (!updated.ok) {
      const facts = { libraryId: failedLibraryId(updated.error), bookIds: namedBookIds(id) };
      return toolError(updated.error.code, describeUpdateError(updated.error), facts);
    }
    const { libraryId, bookId } = updated.value;
    return fencedToolOk(this.nonces, {
      text: (fence) => formatBookUpdate(updated.value, fence),
      data: updated.value,
      fenceData: wireOf,
      facts: { libraryId, bookIds: [bookId] },
    });
  }
}

function describeUpdateError(error: UpdateBookError): string {
  if (error.code !== "invalid_input") return describeSharedError(error);
  // A Field refusal reads the same in calibre_update_books (#278).
  return isFieldRefusal(error) ? describeFieldRefusal(error) : describeInvalidInput(error);
}
