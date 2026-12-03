// Tool seam (#292): calibre_remove_books takes at most 50 book_ids, the cap every Selection named by
// Book ids has (MAX_BOOK_IDS), through the in-memory MCP client over a FakeContentServer.
import { afterEach, describe, expect, it } from "vitest";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { connectStdio, fakeSettings, type Connected } from "../helpers.js";

const open: Connected[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
});

const library = aLibrary({ id: "test-library", name: "test-library" });
const ids = (n: number) => Array.from({ length: n }, (_, at) => at + 1);

/** The answer to a first calibre_remove_books call for Books 1 to `n`, all of them in the Library. */
async function removeFirst(n: number) {
  const server = new FakeContentServer({
    info: { libraries: [library], defaultLibraryId: library.id },
    books: { [library.id]: ids(n).map((id) => aBook({ id })) },
  });
  const connected = await connectStdio({ pin: "2026-07-28" }, [], {
    server,
    settings: { ...fakeSettings, writeEnabled: true },
  });
  open.push(connected);
  const result = await connected.client.callTool({
    name: "calibre_remove_books",
    arguments: { library_id: library.id, book_ids: ids(n) },
  });
  return { result, server };
}

describe("calibre_remove_books: how many book_ids one call takes", () => {
  it("makes the Preview of 50 Books", async () => {
    const { result } = await removeFirst(50);
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toMatchObject({ outcome: "preview", book_ids: ids(50) });
  });

  it("refuses 51 book_ids, with no Preview", async () => {
    const { result, server } = await removeFirst(51);
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toMatch(/Input validation error.*book_ids/);
    expect([result.structuredContent, server.deletions]).toEqual([undefined, []]);
  });
});
