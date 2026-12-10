// calibre_add_books: add local ebook files as new Books (#33). Listed only with the Write gate on
// (ADR-0009). Additive, so no Confirmation (ADR-0003): a duplicate is not uploaded unless the call
// asks for it. Titles in the result are read from the files, so they sit inside the Untrusted fence.
import { Inject, Injectable } from "@nestjs/common";
import { Tool } from "@nestjs/mcp";
import { z } from "zod";
import { ADD_BOOKS, type AddBooks, type AddBooksError } from "../app/add-books.js";
import { NONCE_SOURCE, type NonceSource } from "../app/ports/runtime.js";
import { describeSharedError } from "../domain/diagnosis/shared-error.js";
import type { JsonObject } from "../domain/kernel/json.js";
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
  MAX_FOLDER_FILES,
  SKIP_REASONS,
} from "../domain/write/add-folder.js";
import { CoercedBool, jsonArray } from "./kit/coerce.js";
import { fencedToolOk, type WrapBookText } from "./kit/fenced-result.js";
import { toolError } from "./kit/result.js";
import type { ToolResult } from "./kit/types.js";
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
        `included, up to ${MAX_FOLDER_FILES} (more is invalid_input); hidden, partial and empty files are skipped and counted. It must be in ` +
        "CALIBRE_MCP_ADD_ROOTS, else path_not_allowed: ask the user for the path as their computer shows it.",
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
});

const fileOutcome = z.object({
  path: z.string(),
  outcome: z.enum(["added", "duplicate", "refused", "unconfirmed"]),
  book_id: z.number().optional(),
  title: z.string().optional(),
  fixed: z.array(z.string()).optional(),
  fix_failed: z.string().optional(),
  duplicate_of: z.array(z.number()).optional(),
  reason: z.enum(["isbn", "title", "calibre"]).optional(),
  code: z.string().optional(),
  message: z.string().optional(),
  no_text: z.boolean().optional(),
});

const folderSummary = z.object({
  path: z.string(),
  files: z.number(),
  skipped: z.record(z.string(), z.number()),
  no_text: z.number(),
});

const addBooksOutput = z.object({
  library_id: z.string(),
  files: z.array(fileOutcome),
  folder: folderSummary.optional(),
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
  }
}

function wireOf(report: AddBooksReport, wrap: WrapBookText): JsonObject {
  const wire: JsonObject = { library_id: report.libraryId, files: report.files.map((file) => fileWire(file, wrap)) };
  const { folder } = report;
  if (folder) {
    // keyed by skip reason, as calibre_check_metadata keys its counts by check: values, not field names
    const skipped = Object.fromEntries(
      SKIP_REASONS.flatMap((reason) => {
        const count = folder.skipped[reason];
        return count === undefined ? [] : [[reason, count]];
      }),
    );
    wire.folder = { path: folder.path, files: folder.files, skipped, no_text: folder.noText };
  }
  return wire;
}

/** The message of an error that fails the whole call: the folder's, the input's, or the Library's. */
function describeAddBooksError(error: AddBooksError): string {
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
      "gives each file's outcome: added (with its book_id), duplicate, refused (with the reason), or unconfirmed; " +
      "with folder, paths are relative to it, skipped files are counted, and an added PDF with no text is no_text. " +
      "A call that names no Library while several are served fails with an error that lists them. Not for " +
      "editing a Book already in the Library: use calibre_update_book instead.",
    inputSchema: addBooksInput,
    outputSchema: addBooksOutput,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  })
  async addBooks(input: AddBooksInput): Promise<ToolResult> {
    const report = await this.run({
      paths: input.paths,
      folder: input.folder,
      library: input.library_id,
      allowDuplicate: input.allow_duplicate ?? false,
    });
    // Only the Library can fail the whole call; every file failure is in the report.
    if (!report.ok) return toolError(report.error.code, describeAddBooksError(report.error));
    const bookIds = report.value.files.flatMap((file) => (file.outcome === "added" ? [file.bookId] : []));
    return fencedToolOk(this.nonces, {
      text: (fence) => formatAddBooks(report.value, (text) => fence.wrap(text)),
      data: report.value,
      fenceData: wireOf,
      facts: { libraryId: report.value.libraryId, bookIds },
    });
  }
}
