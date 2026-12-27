// calibre_check_metadata: runs the Metadata checks over a Library, or the part of it a query or
// book_ids name, and lists each Metadata issue with its fix, a page at a time (ADR-0041, #456).
// Read-only, so listed whatever the Write gate says: with it off, the fixes stay and one line says so.
import { Inject, Injectable } from "@nestjs/common";
import { Tool, type McpContext } from "@nestjs/mcp";
import { z } from "zod";
import type { ResolvedBookRef } from "../domain/book/book-ref.js";
import { NONCE_SOURCE, type NonceSource } from "../app/ports/runtime.js";
import { CHECK_METADATA, type CheckMetadata, type CheckMetadataError } from "../app/check-metadata.js";
import { fenceLongValues, LONG_VALUE_CLAUSE } from "../domain/book-text/long-value.js";
import { describeInvalidCheckCursor } from "../domain/curation/check-cursor.js";
import {
  CHECK_ISSUES_LIMIT,
  MAX_CHECKED_BOOKS,
  NO_TEXT_BATCH,
  type MetadataCheckRun,
} from "../domain/curation/check-run.js";
import {
  describeSelectionBoth,
  fenceCheckRun,
  formatCheckRun,
  WRITES_OFF_NOTE,
} from "../domain/curation/check-run-text.js";
import { NAMED_CHECKS, type FixChanges, type MetadataIssue } from "../domain/curation/metadata-check.js";
import { describeSharedError } from "../domain/diagnosis/shared-error.js";
import type { Toolset } from "../domain/kernel/toolset.js";
import { jsonArray, limitParam } from "./kit/coerce.js";
import { bookIdsParam, resolvedBookRef, namedBookIds } from "./kit/book-id.js";
import { fencedToolOk } from "./kit/fenced-result.js";
import { failedLibraryId, toolError } from "./kit/result.js";
import type { ToolResult } from "./kit/types.js";

const checkMetadataInput = z.object({
  query: z
    .string()
    .optional()
    .describe(
      'Calibre search expression naming the Books to check, as calibre_find_books takes it (tags:"python"). ' +
        "Omit it and book_ids to check the whole Library. With a cursor, omit it or repeat it.",
    ),
  book_ids: bookIdsParam(
    "The book_ids to check instead of a query ([12, 15, 40]). With a cursor, omit them or repeat them.",
  ).optional(),
  checks: jsonArray(z.enum(NAMED_CHECKS))
    .optional()
    .describe(
      "Which checks to run; omit for all but no_text. missing_metadata: no real author, publication date, publisher or tags. " +
        "no_isbn: no isbn identifier. isbn_invalid: the ISBN fails its checksum. isbn_not_13: a valid ISBN stored " +
        "as ISBN-10 or with hyphens or spaces. raw_filename_title: the title is a raw file name. authors_suspect: " +
        "an author with no letters, a ; or a comma. author_sort_mismatch: the author sort differs from what the " +
        "authors give (info). series_gaps: a missing or repeated number in a series (info). no_text: no text to read or search, as in a scan that " +
        `needs OCR; it opens each Book's file, at most ${NO_TEXT_BATCH} Books a call, so pass the cursor until it is done. With a cursor, omit ` +
        "them or repeat them.",
    ),
  library_id: z
    .string()
    .optional()
    .describe("Library ID (or display name) from calibre_list_libraries. Omit for the default Library."),
  limit: limitParam(CHECK_ISSUES_LIMIT, {
    before: "Issue lines per page",
    after: "The counts per check always cover the whole run; for no_text, the Books checked so far.",
  }),
  cursor: z
    .string()
    .optional()
    .describe("The next_cursor from the previous result, to get the next page of the same run."),
});

// Plain numbers, not .int(): each integer bound costs about 100 characters of the ADR-0010 budget.
const checkMetadataOutput = z.object({
  library_id: z.string(),
  query: z.string().nullable(),
  sent_query: z.string().nullable(),
  // absent when there are none, as in calibre_update_books
  hints: z.array(z.string()).optional(),
  book_ids: z.array(resolvedBookRef).nullable(),
  matched: z.number(),
  books_read: z.number(),
  capped: z.boolean(),
  not_found: z.array(resolvedBookRef),
  counts: z.record(z.string(), z.number()),
  // only in a run that asks for no_text (#459): books_checked, books_total and could_not_tell; a loose
  // record, as counts, since declaring them costs 130 characters more
  no_text_progress: z.record(z.string(), z.number()).optional(),
  total: z.number(),
  offset: z.number(),
  issues: z.array(
    z.object({
      book_id: z.number(),
      title: z.string(),
      check: z.string(),
      severity: z.string(),
      message: z.string(),
      fix: z.object({
        advice: z.string(),
        tool: z.string().nullable(),
        // by the wire names calibre_update_book takes them by: identifiers or author_sort (#458, #524)
        changes: z.record(z.string(), z.unknown()).nullable(),
      }),
    }),
  ),
  next_cursor: z.string().nullable(),
  writes_off_note: z.string().nullable(),
});

type CheckMetadataInput = z.infer<typeof checkMetadataInput>;
type DeclaredWire = z.infer<typeof checkMetadataOutput>;
// The schema declares `changes` loose to stay within budget; the issue's own fix has its shape.
type ChangesWire = { identifiers: Record<string, string> } | { author_sort: string };
type IssueWire = Omit<DeclaredWire["issues"][number], "fix"> & {
  fix: { advice: string; tool: string | null; changes: ChangesWire | null };
};
// The optional fields without `| undefined`, as a JsonObject takes them.
type CheckMetadataWire = Omit<DeclaredWire, "issues" | "hints" | "no_text_progress" | "book_ids" | "not_found"> & {
  issues: IssueWire[];
  book_ids: ResolvedBookRef[] | null;
  not_found: ResolvedBookRef[];
  hints?: string[];
  no_text_progress?: { books_checked: number; books_total: number; could_not_tell: number };
};

/** A fix's change under its wire name. */
function changesWire(changes: FixChanges): ChangesWire {
  return "authorSort" in changes ? { author_sort: changes.authorSort } : { identifiers: changes.identifiers };
}

/** One issue under its wire names. */
function issueWire({
  bookId,
  title,
  check,
  severity,
  message,
  fix,
}: MetadataIssue): CheckMetadataWire["issues"][number] {
  const changes = fix.changes === null ? null : changesWire(fix.changes);
  return { book_id: bookId, title, check, severity, message, fix: { advice: fix.advice, tool: fix.tool, changes } };
}

/** The run under its wire names (ADR-0008, *Wire names*); the counts, keyed by check in run order, name its checks. */
function wireOf(run: MetadataCheckRun): CheckMetadataWire {
  return {
    library_id: run.libraryId,
    query: run.query,
    sent_query: run.sentQuery,
    ...(run.hints.length > 0 && { hints: run.hints }),
    book_ids: run.bookIds,
    matched: run.matched,
    books_read: run.booksRead,
    capped: run.capped,
    not_found: run.notFound,
    counts: Object.fromEntries(run.counts.map(({ check, count }) => [check, count])),
    ...(run.textProgress && {
      no_text_progress: {
        books_checked: run.textProgress.checked,
        books_total: run.textProgress.total,
        could_not_tell: run.textProgress.unknown,
      },
    }),
    total: run.total,
    offset: run.offset,
    issues: run.issues.map(issueWire),
    next_cursor: run.nextCursor,
    writes_off_note: run.writesOff ? WRITES_OFF_NOTE : null,
  };
}

function describeError(error: CheckMetadataError): string {
  switch (error.code) {
    case "invalid_cursor":
      return describeInvalidCheckCursor(error);
    case "invalid_input":
      return describeSelectionBoth();
    default:
      return describeSharedError(error);
  }
}

/** `calibre_check_metadata`: the Metadata issues of a Library, or part of it, each with its fix. */
@Injectable()
export class CheckMetadataTool {
  /** Listed only when CALIBRE_MCP_TOOLSETS turns this Toolset on (#178). */
  static readonly toolset: Toolset = "curation";

  // Explicit @Inject: the build does not emit decorator metadata (see AGENTS.md).
  constructor(
    @Inject(CHECK_METADATA) private readonly run: CheckMetadata,
    @Inject(NONCE_SOURCE) private readonly nonces: NonceSource,
  ) {}

  @Tool({
    name: "calibre_check_metadata",
    title: "Check Calibre metadata",
    description:
      "Check the metadata of my Calibre library for problems (ISBN, missing Fields, titles, authors, series gaps) " +
      "and list each one with its fix. It finds Books with no ISBN, an ISBN that fails its checksum or is stored " +
      "as ISBN-10 or with hyphens; missing authors, publication date, publisher or tags; a title that is a raw file " +
      "name; suspect authors; an author sort that does not match the authors; gaps in a series; and, if asked, no text. Use it when the " +
      "user wants to clean up or audit their library's metadata. Checks the whole Library, or the Books a Calibre query or " +
      `book_ids name, up to ${MAX_CHECKED_BOOKS} Books; a run past that says so. Every page gives the counts per ` +
      "check over the whole run, then issue lines sorted by check and book_id; a line whose fix is known carries " +
      "the ready change of the Book's Fields. Changes nothing itself. When more issues remain, the result " +
      "ends with a cursor: pass it back for the next page. Not for finding Books by their Fields: use " +
      "calibre_find_books instead. " +
      LONG_VALUE_CLAUSE,
    inputSchema: checkMetadataInput,
    outputSchema: checkMetadataOutput,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  })
  async checkMetadata(input: CheckMetadataInput, ctx: McpContext): Promise<ToolResult> {
    const run = await this.run({
      library: input.library_id,
      query: input.query,
      bookIds: input.book_ids,
      checks: input.checks,
      limit: input.limit,
      cursor: input.cursor,
      // a cancelled call stops the conversion it started (#151)
      signal: ctx.signal,
    });
    if (!run.ok) {
      const facts = { libraryId: failedLibraryId(run.error), bookIds: (input.book_ids ?? []).flatMap(namedBookIds) };
      return toolError(run.error.code, describeError(run.error), facts);
    }
    const { libraryId, issues } = run.value;
    const bookIds = issues.map((issue) => issue.bookId);
    return fencedToolOk(this.nonces, {
      text: (fence) => formatCheckRun(run.value, fence),
      data: run.value,
      fenceData: (data, wrap) => wireOf(fenceCheckRun(data, fenceLongValues(wrap))),
      facts: { libraryId, bookIds },
    });
  }
}
