// calibre_reader_bytes: the app-only tool the Reader calls with the Handle of a calibre_show_book result
// (ADR-0051, #713): one chunk of that PDF, at most 512 KiB, as an embedded resource blob; the text is a
// one-line summary, never the bytes. A chunk of a file that changed since is refused.
import { Inject, Injectable } from "@nestjs/common";
import { Tool } from "@nestjs/mcp";
import { z } from "zod";
import { READER_BYTES, type ReaderBytes, type ReaderBytesError } from "../app/reader-bytes.js";
import { describeSharedError } from "../domain/diagnosis/shared-error.js";
import type { Toolset } from "../domain/kernel/toolset.js";
import {
  describeInvalidReaderHandle,
  describeRangePastEnd,
  describeReaderFileChanged,
  formatReaderChunk,
  READER_CHUNK_LIMIT,
  readerFileUri,
} from "../domain/widget/reader-text.js";
import { CoercedInt, limitParam } from "./kit/coerce.js";
import { failedLibraryId, toolError, toolOkWithResource } from "./kit/result.js";
import type { ToolResult } from "./kit/types.js";
import { APP_ONLY } from "./kit/widgets.js";

const readerBytesInput = z.object({
  handle: z.string().describe("The widget_handle a calibre_show_book result gives."),
  start: CoercedInt()
    .refine((n) => n >= 0, "start is 0 or more")
    .describe("The first byte to read, from 0."),
  length: limitParam(READER_CHUNK_LIMIT, {
    before: "How many bytes to read",
    after: "A range past the end stops there.",
  }),
});

const readerBytesOutput = z.object({
  library_id: z.string(),
  book_id: z.number().int(),
  format: z.string(),
  start: z.number().int(),
  length: z.number().int().describe("The bytes served: fewer than asked when the range runs past the end."),
  total_size: z.number().int(),
});

function describeError(error: ReaderBytesError): string {
  if (error.code === "invalid_position") return describeRangePastEnd(error);
  if (error.code !== "invalid_handle") return describeSharedError(error);
  return "reason" in error ? describeReaderFileChanged() : describeInvalidReaderHandle();
}

/** `calibre_reader_bytes`: one chunk of the PDF a Reader shows, for the Reader only. */
@Injectable()
export class ReaderBytesTool {
  /** Listed only when CALIBRE_MCP_TOOLSETS turns this Toolset on (#178). */
  static readonly toolset: Toolset = "reader";

  // Explicit @Inject: the build does not emit decorator metadata (see AGENTS.md).
  constructor(@Inject(READER_BYTES) private readonly run: ReaderBytes) {}

  @Tool({
    name: "calibre_reader_bytes",
    title: "Bytes of a book's PDF for the reader",
    description:
      "Read one chunk of the PDF the reader shows, for the reader drawn beside a book I opened in the chat. " +
      "Use it only from the reader, with that result's widget_handle. Not for reading a Book: use calibre_read_book instead. " +
      "A handle this server did not issue, or of a file that changed since, comes back as an invalid_handle error.",
    inputSchema: readerBytesInput,
    outputSchema: readerBytesOutput,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    _meta: APP_ONLY,
  })
  async readerBytes(input: z.infer<typeof readerBytesInput>): Promise<ToolResult> {
    const chunk = await this.run({ handle: input.handle, start: input.start, length: input.length });
    if (!chunk.ok) {
      const facts = {
        libraryId: failedLibraryId(chunk.error),
        bookIds: "bookId" in chunk.error ? [chunk.error.bookId] : [],
      };
      return toolError(chunk.error.code, describeError(chunk.error), facts);
    }
    const { libraryId, bookId, format, start, bytes, totalSize } = chunk.value;
    return toolOkWithResource(
      formatReaderChunk(chunk.value),
      { library_id: libraryId, book_id: bookId, format, start, length: bytes.length, total_size: totalSize },
      {
        resource: {
          type: "resource",
          resource: {
            uri: readerFileUri(chunk.value),
            mimeType: "application/pdf",
            blob: Buffer.from(bytes).toString("base64"),
          },
        },
        facts: { libraryId, bookIds: [bookId] },
      },
    );
  }
}
