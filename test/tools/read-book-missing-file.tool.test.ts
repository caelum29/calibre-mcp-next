// Tool seam (#960): calibre_read_book of a Format that Calibre lists and whose file is gone from the disk
// answers format_file_missing, through the in-memory MCP client, the real use-case and FakeContentServer.
import { afterEach, describe, expect, it } from "vitest";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer, formatFileKey } from "../fakes/fake-content-server.js";
import { connectStdio, type Connected } from "../helpers.js";

const open: Connected[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
});

const shelf = aLibrary({ id: "Shelf" });
const book = aBook({ id: 3, formats: ["EPUB"] });

const MESSAGE =
  "Calibre lists the EPUB of Book 3, but its file is not there. Ask the user to check the Library in Calibre, or read another Format (calibre_get_book lists them).";

describe("calibre_read_book of a Format whose file is gone", () => {
  it("gives the code and the cause in the text and in structuredContent", async () => {
    const server = new FakeContentServer({
      info: { libraries: [shelf], defaultLibraryId: shelf.id },
      books: { [shelf.id]: [book] },
      missingFiles: [formatFileKey(shelf.id, book.id, "EPUB")],
    });
    const connected = await connectStdio({ pin: "2026-07-28" }, [], { server });
    open.push(connected);
    const result = await connected.client.callTool({ name: "calibre_read_book", arguments: { book_id: book.id } });
    expect(result.isError).toBe(true);
    expect(result.content).toEqual([{ type: "text", text: expect.stringContaining(MESSAGE) }]);
    expect(result.structuredContent).toEqual({
      error: { code: "format_file_missing", message: expect.stringContaining(MESSAGE), retryable: false },
    });
  });
});
