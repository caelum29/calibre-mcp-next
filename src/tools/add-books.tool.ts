// calibre_add_books: add local ebook files as new Books (#33), by paths or by a Folder import in pages
// a Cursor continues (ADR-0047). Listed only with the Write gate on (ADR-0009). Additive, so paths and a
// folder of up to 20 files ask nothing; a larger folder first returns a Preview the human confirms once,
// by elicitation or in-band (ADR-0003, ADR-0034, #574). A duplicate is not uploaded unless the call asks
// for it. Titles in the result are read from the files, so they sit inside the Untrusted fence.
import { Inject, Injectable } from "@nestjs/common";
import { Tool, type McpContext } from "@nestjs/mcp";
import { z } from "zod";
import { ADD_BOOKS, type AddBooks, type AddBooksError } from "../app/add-books.js";
import { NONCE_SOURCE, type NonceSource } from "../app/ports/runtime.js";
import { describeSharedError } from "../domain/diagnosis/shared-error.js";
import type { JsonObject } from "../domain/kernel/json.js";
import { ok, type Result } from "../domain/kernel/result.js";
import {
  describeAddRefusal,
  describeUnconfirmedUpload,
  formatAddBooks,
  MAX_FILES,
  type AddBooksReport,
  type FileOutcome,
} from "../domain/write/add-books.js";
import {
  describeFolderModeError,
  FOLDER_FORMATS,
  isFolderModeError,
  skipCountsInOrder,
  type FolderSummary,
} from "../domain/write/add-folder.js";
import { describeInvalidAddCursor } from "../domain/write/add-cursor.js";
import { MAX_PAGE_FILES, PAGE_MS } from "../domain/write/add-page.js";
import {
  ASK_ABOVE_FILES,
  describeFolderConfirmationRefused,
  folderQuestion,
  type FolderPreview,
} from "../domain/write/add-preview.js";
import { CoercedBool, jsonArray } from "./kit/coerce.js";
import { confirmedWrite } from "./kit/confirmed-write.js";
import { fencedToolOk, type WrapBookText } from "./kit/fenced-result.js";
import { failedLibraryId, toolError } from "./kit/result.js";
import type { InputRequiredResult, ToolResult } from "./kit/types.js";
import type { Toolset } from "../domain/kernel/toolset.js";

const addBooksInput = z.object({
  paths: jsonArray(z.string().min(1), { min: 1, max: MAX_FILES })
    .optional()
    .describe(
      `Absolute paths of the ebook files to add (EPUB, PDF, MOBI, …), 1 to ${MAX_FILES}. Each must be inside a folder ` +
        "listed in CALIBRE_MCP_ADD_ROOTS (by default the user's Documents and Downloads). Give paths or folder, not both.",
    ),
  folder: z
    .string()
    .min(1)
    .optional()
    .describe(
      `Absolute path of a folder to add instead of paths: its ebook files (${FOLDER_FORMATS.join(", ")}), sub-folders ` +
        `included; hidden, partial and empty files are skipped and counted; a file with the same bytes as an earlier one is same_file, not uploaded, even with allow_duplicate. It must be in ` +
        "CALIBRE_MCP_ADD_ROOTS, else path_not_allowed: ask the user for the path as their computer shows it. A call " +
        `starts no file after ${PAGE_MS / 1000} s or ${MAX_PAGE_FILES} files: while the result has next_cursor, call again with cursor. ` +
        `More than ${ASK_ABOVE_FILES} files first return a Preview and upload nothing.`,
    ),
  cursor: z
    .string()
    .optional()
    .describe(
      "The next_cursor from the previous folder result, to add the folder's next files. Not with paths; folder, " +
        "library_id and allow_duplicate may be omitted: the cursor holds them.",
    ),
  tags_from_folders: CoercedBool()
    .optional()
    .describe(
      "Only with folder: give each added Book its parent folders inside folder as tags (Programming/Kafka/x.pdf: Programming, Kafka). Default false. A cursor carries it; with a confirmation, pass it as the Preview call did.",
    ),
  library_id: z
    .string()
    .optional()
    .describe(
      "Library ID (or display name) from calibre_list_libraries. Required when the Content Server serves more than one Library.",
    ),
  allow_duplicate: CoercedBool()
    .optional()
    .describe("Upload a file even when the Library already holds the same Book. Default false."),
  confirmation: z
    .string()
    .optional()
    .describe(
      "Only when a folder's Preview asked for it: the confirmation it gave, passed with the same folder after the user said yes. Clients that ask the user themselves never need it; a cursor carries it.",
    ),
});

const fileOutcome = z.object({
  path: z.string(),
  outcome: z.enum(["added", "duplicate", "refused", "unconfirmed", "same_file"]),
  book_id: z.number().optional(),
  title: z.string().optional(),
  fixed: z.array(z.string()).optional(),
  fix_failed: z.string().optional(),
  duplicate_of: z.array(z.number()).optional(),
  reason: z.enum(["isbn", "title", "calibre"]).optional(),
  code: z.string().optional(),
  message: z.string().optional(),
  no_text: z.boolean().optional(),
  same_as: z.string().optional(),
});

const folderSummary = z.object({
  path: z.string(),
  files: z.number(),
  // a record by skip reason; z.record would add a propertyNames that says nothing and costs the schema limit
  skipped: z.object({}).catchall(z.number()),
  no_text: z.number(),
});

const runTotals = z.object({
  added: z.number(),
  duplicate: z.number(),
  refused: z.number(),
  unconfirmed: z.number(),
  no_text: z.number(),
  same_file: z.number().optional(),
});

const folderPreview = z.object({
  bytes: z.number(),
  formats: z.array(z.object({ format: z.string(), files: z.number(), bytes: z.number() })),
  sub_folders: z.array(z.object({ path: z.string(), files: z.number() })),
  first_paths: z.array(z.string()),
});

const addBooksOutput = z.object({
  library_id: z.string(),
  files: z.array(fileOutcome),
  folder: folderSummary.optional(),
  next_cursor: z.string().nullable().optional(),
  totals: runTotals.optional(),
  unconfirmed_files: z.array(z.string()).optional(),
  check_query: z.string().optional(),
  preview: folderPreview.optional(),
  confirmation: z.string().optional(),
  expires_at: z.string().optional(),
  declined: z.boolean().optional(),
});

type AddBooksInput = z.infer<typeof addBooksInput>;

/** One file's outcome under its wire names (ADR-0008, *Wire names*); its title fenced. */
function fileWire(file: FileOutcome, wrap: WrapBookText): JsonObject {
  const { path } = file;
  switch (file.outcome) {
    case "added": {
      const wire: JsonObject = {
        path,
        outcome: "added",
        book_id: file.bookId,
        title: wrap(file.title),
        fixed: file.fixed,
      };
      if (file.fixFailed !== undefined) wire.fix_failed = file.fixFailed;
      if (file.noText) wire.no_text = true;
      return wire;
    }
    case "duplicate":
      return {
        path,
        outcome: "duplicate",
        title: wrap(file.title),
        duplicate_of: file.duplicateOf,
        reason: file.reason,
      };
    case "refused":
      return { path, outcome: "refused", code: file.error.code, message: describeAddRefusal(file.error) };
    case "unconfirmed":
      return { path, outcome: "unconfirmed", code: "write_unconfirmed", message: describeUnconfirmedUpload() };
    case "same_file":
      return { path, outcome: "same_file", same_as: file.sameAs };
  }
}

/** A folder page under its wire names: the next page's cursor, or null beside the run's totals. */
function pageWire(page: NonNullable<AddBooksReport["page"]>): JsonObject {
  if ("nextCursor" in page) return { next_cursor: page.nextCursor };
  const { noText, sameFile, ...counts } = page.totals;
  const totals: JsonObject = { ...counts, no_text: noText };
  if (sameFile !== undefined) totals.same_file = sameFile;
  return { next_cursor: null, totals, unconfirmed_files: page.unconfirmed };
}

/** A folder's Preview under its wire names, with its confirmation beside it as the other Write tools give theirs. */
function previewWire(preview: FolderPreview): JsonObject {
  const { bytes, formats, subFolders, firstPaths, confirmation, expiresAt } = preview;
  const shares = formats.map((share) => ({ format: share.format, files: share.files, bytes: share.bytes }));
  const subs = subFolders.map((sub) => ({ path: sub.path, files: sub.files }));
  return {
    preview: { bytes, formats: shares, sub_folders: subs, first_paths: firstPaths },
    confirmation,
    expires_at: expiresAt,
  };
}

function wireOf(report: AddBooksReport, wrap: WrapBookText): JsonObject {
  const wire: JsonObject = { library_id: report.libraryId, files: report.files.map((file) => fileWire(file, wrap)) };
  const { folder } = report;
  if (folder) {
    // keyed by skip reason, as calibre_check_metadata keys its counts by check: values, not field names
    const skipped = Object.fromEntries(skipCountsInOrder(folder.skipped));
    wire.folder = { path: folder.path, files: folder.files, skipped, no_text: folder.noText };
  }
  if (report.preview) return { ...wire, ...previewWire(report.preview) };
  if (report.declined) return { ...wire, declined: true };
  if (report.checkQuery !== undefined) wire.check_query = report.checkQuery;
  return report.page ? { ...wire, ...pageWire(report.page) } : wire;
}

/** A report as confirmedWrite reads it: a folder's Preview, which asks the human, or any other report. */
type Asked =
  | { outcome: "preview"; confirmation: string; report: AddBooksReport; preview: FolderPreview; summary: FolderSummary }
  | { outcome: "report"; report: AddBooksReport };

function askedOf(report: AddBooksReport): Asked {
  const { preview, folder } = report;
  if (!preview || !folder) return { outcome: "report", report };
  return { outcome: "preview", confirmation: preview.confirmation, report, preview, summary: folder };
}

/** The form message of a folder's Preview. */
const questionOf = ({ report, preview, summary }: Extract<Asked, { outcome: "preview" }>): string =>
  folderQuestion(report.libraryId, { summary, preview });

/** The message of an error that fails the whole call: the Cursor's, the folder's, the input's, or the Library's. */
function describeAddBooksError(error: AddBooksError): string {
  if (error.code === "invalid_cursor") return describeInvalidAddCursor(error);
  if (error.code === "confirmation_invalid") return describeFolderConfirmationRefused(error);
  return isFolderModeError(error) ? describeFolderModeError(error) : describeSharedError(error);
}

/** `calibre_add_books`: add local files as Books, each checked for a duplicate before it is uploaded. */
@Injectable()
export class AddBooksTool {
  /** Listed only when CALIBRE_MCP_TOOLSETS turns this Toolset on (#178). */
  static readonly toolset: Toolset = "write";

  // Explicit @Inject: the build does not emit decorator metadata (see AGENTS.md).
  constructor(
    @Inject(ADD_BOOKS) private readonly run: AddBooks,
    @Inject(NONCE_SOURCE) private readonly nonces: NonceSource,
  ) {}

  @Tool({
    name: "calibre_add_books",
    title: "Add ebook files to Calibre",
    description:
      `Add ebook files, or a folder of them, from this computer to my Calibre library as new books, up to ${MAX_FILES} ` +
      "per call. Use it when the user asks to import, add or upload book files or a folder of books. Before uploading a file it reads the file's own title, " +
      "authors and ISBN and looks for the same book in the Library: a duplicate is not uploaded, and the result " +
      "names the book it matches (call again with allow_duplicate: true to add it anyway). After an upload it " +
      "replaces a title Calibre took from a file name with a readable one and adds the ISBN it found. The result " +
      "gives each file's outcome: added (with its book_id), duplicate, refused (with the reason), unconfirmed or same_file; " +
      "with folder, paths are relative to it, skipped files are counted, and an added PDF with no text is no_text. " +
      "A folder with next_cursor is not done. " +
      "A call that names no Library while several are served fails with an error that lists them. Not for " +
      "editing a Book already in the Library: use calibre_update_book instead.",
    inputSchema: addBooksInput,
    outputSchema: addBooksOutput,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  })
  /** The files' outcomes, or a large folder's Preview as a form for the human or as an in-band result. */
  async addBooks(input: AddBooksInput, ctx: McpContext): Promise<ToolResult | InputRequiredResult> {
    const request = {
      paths: input.paths,
      folder: input.folder,
      cursor: input.cursor,
      tagsFromFolders: input.tags_from_folders,
      library: input.library_id,
      allowDuplicate: input.allow_duplicate,
    };
    return confirmedWrite(ctx, input.confirmation, {
      run: async (confirmation) => {
        const report = await this.run({ ...request, confirmation });
        return report.ok ? ok(askedOf(report.value)) : report;
      },
      question: questionOf,
      facts: ({ report }) => ({ libraryId: report.libraryId }),
      result: (report) => this.#result(report),
    });
  }

  #result(asked: Result<Asked, AddBooksError>): ToolResult {
    // The input, the folder, the Confirmation and the Library can fail the whole call, each before any
    // file is uploaded; every file failure is in the report.
    if (!asked.ok) {
      const facts = { libraryId: failedLibraryId(asked.error) };
      return toolError(asked.error.code, describeAddBooksError(asked.error), facts);
    }
    const { report } = asked.value;
    const bookIds = report.files.flatMap((file) => (file.outcome === "added" ? [file.bookId] : []));
    return fencedToolOk(this.nonces, {
      text: (fence) => formatAddBooks(report, (text) => fence.wrap(text)),
      data: report,
      fenceData: wireOf,
      facts: { libraryId: report.libraryId, bookIds },
    });
  }
}
