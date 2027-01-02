// Tool seam (#867): a Book text tool asked for a Format the Book does not have refuses with the
// Book's Formats and reads no other. Over the real BookTextSource, so "no download" is what happened.
import { afterEach, describe, expect, it } from "vitest";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { connectStdio, type Connected } from "../helpers.js";

const open: Connected[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
});

const myBooks = aLibrary({ id: "My_Books", name: "My Books" });

async function connect() {
  const server = new FakeContentServer({
    info: { libraries: [myBooks], defaultLibraryId: myBooks.id },
    books: { [myBooks.id]: [aBook({ id: 5, formats: ["EPUB"] })] },
  });
  const connected = await connectStdio({ pin: "2026-07-28" }, [], { server });
  open.push(connected);
  return { client: connected.client, server };
}

describe("a Book text tool asked for a Format the Book does not have", () => {
  it.each([
    ["calibre_read_book", { book_id: 5, format: "PDF" }],
    ["calibre_get_book_outline", { book_id: 5, format: "PDF" }],
    ["calibre_search_in_book", { book_id: 5, query: "x", format: "PDF" }],
  ])("%s answers format_not_found with its Formats, before any download", async (name, args) => {
    const { client, server } = await connect();
    const result = await client.callTool({ name, arguments: args });
    expect(result.isError).toBe(true);
    expect(result.content).toEqual([
      {
        type: "text",
        text: "[format_not_found] Book 5 has no PDF Format; it has EPUB. Pass one of them as format, or omit format.",
      },
    ]);
    expect(server.downloads).toEqual([]);
  });
});
