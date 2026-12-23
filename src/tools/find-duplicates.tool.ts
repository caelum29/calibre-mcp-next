// calibre_find_duplicates: the Duplicate groups of a Library, or of the Books a query or book_ids
// select, each compared with the whole Library, with its verdict, what its Books share and where they
// differ, and its Target Book (Spec #483, #490). Read-only, so listed whatever the Write gate says.
import { Inject, Injectable } from "@nestjs/common";
import { Tool } from "@nestjs/mcp";
import { z } from "zod";
import { FIND_DUPLICATES, type FindDuplicates, type FindDuplicatesError } from "../app/find-duplicates.js";
import { describeSelectionBoth } from "../domain/curation/check-run-text.js";
import { describeInvalidDuplicateCursor } from "../domain/curation/duplicate-cursor.js";
import {
  DUPLICATE_GROUPS_LIMIT,
  MAX_COMPARED_BOOKS,
  type DuplicateGroupReport,
  type DifferFact,
  type DuplicateBook,
  type DuplicateRun,
  type GroupFact,
  type SharedFact,
} from "../domain/curation/duplicate-run.js";
import {
  ANNOTATIONS_UNAVAILABLE_NOTES,
  DUPLICATES_WRITES_OFF_NOTE,
  formatDuplicateRun,
} from "../domain/curation/duplicate-run-text.js";
import { describeSharedError } from "../domain/diagnosis/shared-error.js";
import type { JsonObject } from "../domain/kernel/json.js";
import type { Toolset } from "../domain/kernel/toolset.js";
import { CoercedInt, jsonArray, limitParam } from "./kit/coerce.js";
import { failedLibraryId, toolError, toolOk } from "./kit/result.js";
import type { ToolResult } from "./kit/types.js";

const findDuplicatesInput = z.object({
  query: z
    .string()
    .optional()
    .describe(
      'Calibre search expression naming whose Duplicates to find (authors:"=Martin Fowler"); each is compared ' +
        "with the whole Library. Omit it and book_ids for the whole Library. With a cursor, omit it or repeat it.",
    ),
  book_ids: jsonArray(CoercedInt())
    .optional()
    .describe("The book_ids whose Duplicates to find instead of a query ([327]). With a cursor, omit or repeat them."),
  library_id: z
    .string()
    .optional()
    .describe("Library ID (or display name) from calibre_list_libraries. Omit for the default Library."),
  limit: limitParam(DUPLICATE_GROUPS_LIMIT, {
    before: "Duplicate groups per page",
    after: "A group lists all its Books, selected or not.",
  }),
  cursor: z
    .string()
    .optional()
    .describe("The next_cursor from the previous result, to get the next page of the same run."),
});

// Optional, not nullable: an absent value costs no schema characters (ADR-0010 budget).
const factWire = z.object({
  fact: z.string(),
  book_ids: z.array(z.number()),
  value: z.string().optional(),
  sizes: z.array(z.number()).optional(),
});

// Plain numbers, not .int(): each integer bound costs about 100 characters of the ADR-0010 budget.
const findDuplicatesOutput = z.object({
  library_id: z.string(),
  query: z.string().optional(),
  sent_query: z.string().optional(),
  hints: z.array(z.string()).optional(),
  book_ids: z.array(z.number()).optional(),
  library_books: z.number(),
  compared: z.number(),
  selected: z.number(),
  capped: z.boolean(),
  not_found: z.array(z.number()),
  total: z.number(),
  groups: z.array(
    z.object({
      verdict: z.string(),
      books: z.array(
        z.object({
          book_id: z.number(),
          title: z.string(),
          authors: z.array(z.string()),
          formats: z.array(z.string()),
          isbn: z.string().optional(),
          published: z.string().optional(),
          languages: z.array(z.string()),
          selected: z.boolean(),
          annotation_count: z.number().optional(),
        }),
      ),
      shared: z.array(factWire),
      differ: z.array(factWire),
      target_id: z.number(),
      target_rule: z.string(),
      source_ids: z.array(z.number()),
    }),
  ),
  next_cursor: z.string().nullable(),
  writes_off_note: z.string().nullable(),
  annotations_note: z.string().optional(),
});

type FindDuplicatesInput = z.infer<typeof findDuplicatesInput>;

/** One shared or differing fact under its wire names; a fact without a value has none. */
const factOf = ({ fact, bookIds, value, sizes }: GroupFact<SharedFact | DifferFact>) => ({
  fact,
  book_ids: bookIds,
  ...(value !== null && { value }),
  ...(sizes !== undefined && { sizes }),
});

/** One Book under its wire names; no ISBN or publication date is left out. */
const bookWire = (book: DuplicateBook) => {
  const { id, title, authors, formats, isbn, published, languages, selected, annotationCount } = book;
  return {
    book_id: id,
    title,
    authors,
    formats,
    ...(isbn !== null && { isbn }),
    ...(published !== null && { published }),
    languages,
    selected,
    ...(typeof annotationCount === "number" && { annotation_count: annotationCount }),
  };
};

/** One group under its wire names. */
function groupWire(group: DuplicateGroupReport): JsonObject {
  return {
    verdict: group.verdict,
    books: group.books.map(bookWire),
    shared: group.shared.map(factOf),
    differ: group.differ.map(factOf),
    target_id: group.targetId,
    target_rule: group.targetRule,
    source_ids: group.sourceIds,
  };
}

/** The run under its wire names (ADR-0008, *Wire names*). */
function wireOf(run: DuplicateRun): JsonObject {
  return {
    library_id: run.libraryId,
    ...(run.query !== null && { query: run.query }),
    ...(run.sentQuery !== null && { sent_query: run.sentQuery }),
    ...(run.hints.length > 0 && { hints: run.hints }),
    ...(run.bookIds !== null && { book_ids: run.bookIds }),
    library_books: run.libraryBooks,
    compared: run.compared,
    selected: run.selected,
    capped: run.capped,
    not_found: run.notFound,
    total: run.total,
    groups: run.groups.map(groupWire),
    next_cursor: run.nextCursor,
    writes_off_note: run.writesOff ? DUPLICATES_WRITES_OFF_NOTE : null,
    ...(run.annotationsUnavailable !== undefined && {
      annotations_note: ANNOTATIONS_UNAVAILABLE_NOTES[run.annotationsUnavailable],
    }),
  };
}

function describeError(error: FindDuplicatesError): string {
  switch (error.code) {
    case "invalid_cursor":
      return describeInvalidDuplicateCursor(error);
    case "invalid_input":
      return describeSelectionBoth();
    default:
      return describeSharedError(error);
  }
}

/** `calibre_find_duplicates`: the Duplicate groups of a Library, or of some of its Books. */
@Injectable()
export class FindDuplicatesTool {
  /** Listed only when CALIBRE_MCP_TOOLSETS turns this Toolset on (#178). */
  static readonly toolset: Toolset = "curation";

  // Explicit @Inject: the build does not emit decorator metadata (see AGENTS.md).
  constructor(@Inject(FIND_DUPLICATES) private readonly run: FindDuplicates) {}

  @Tool({
    name: "calibre_find_duplicates",
    title: "Find duplicate books",
    description:
      "Find duplicate books in my Calibre library: copies with the same ISBN, or the same title and authors once " +
      "case, accents, punctuation (except + and # in titles) and edition suffixes are set aside. Use it when " +
      'the user asks "do I have duplicates?" or "is there another copy of this book?". Each group gives a verdict (same; edition? when only ' +
      "one title names a later edition; different), what its Books share and where they differ (two ISBNs, " +
      "languages that differ: likely a translation), each Book's Formats, ISBN, date and languages, and the Book " +
      "to keep with the rule that chose it. Compares the whole Library, or the Books a Calibre query or book_ids " +
      `select against the whole Library; a Library over ${MAX_COMPARED_BOOKS} Books cannot be compared whole and needs a query or book_ids. ` +
      'Changes nothing: merge a group in Calibre with "Merge book records", deleting the other records. When more groups remain, the result ends with a cursor. ' +
      "Not for finding a Book by its Fields: use calibre_find_books instead.",
    inputSchema: findDuplicatesInput,
    outputSchema: findDuplicatesOutput,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  })
  async findDuplicates(input: FindDuplicatesInput): Promise<ToolResult> {
    const run = await this.run({
      library: input.library_id,
      query: input.query,
      bookIds: input.book_ids,
      limit: input.limit,
      cursor: input.cursor,
    });
    if (!run.ok) {
      const facts = { libraryId: failedLibraryId(run.error), bookIds: input.book_ids ?? [] };
      return toolError(run.error.code, describeError(run.error), facts);
    }
    const { libraryId, groups } = run.value;
    const bookIds = groups.flatMap((group) => group.books.map((book) => book.id));
    return toolOk(formatDuplicateRun(run.value), wireOf(run.value), { libraryId, bookIds });
  }
}
