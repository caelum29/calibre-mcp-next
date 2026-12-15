// Tool seam: calibre_search_full_text pages with a Cursor through the in-memory MCP client (#447):
// `next_cursor` in the text and in structuredContent, the next page from the Cursor alone, a count for
// limit 0, and the refusals of a Cursor of another tool or another search.
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { NONCE_SOURCE } from "../../src/app/ports/runtime.js";
import { parityGaps } from "../catalog/channel-parity.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { FakeNonceSource } from "../fakes/fake-nonce-source.js";
import { connectStdio, type Connected } from "../helpers.js";

const open: Connected[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
});

const myBooks = aLibrary({ id: "My_Books", name: "My Books" });
const ids = Array.from({ length: 25 }, (_, i) => 101 + i);

/** My_Books has full-text search on and 25 Books matching darcy, 101 best. */
const shelf = () =>
  new FakeContentServer({
    info: { libraries: [myBooks], defaultLibraryId: myBooks.id },
    ftsLibraryIds: [myBooks.id],
    books: { [myBooks.id]: ids.map((id) => aBook({ id, title: `Book ${id}` })) },
    fullText: {
      [myBooks.id]: {
        darcy: { bookIds: ids, snippets: Object.fromEntries(ids.map((id) => [id, [`…\u001cDarcy\u001e ${id}…`]])) },
      },
    },
    ftsIndexing: { left: 0, total: 25 },
  });

async function connect() {
  const connected = await connectStdio({ pin: "2026-07-28" }, [], {
    server: shelf(),
    providerOverrides: [{ token: NONCE_SOURCE, value: new FakeNonceSource() }],
  });
  open.push(connected);
  return connected.client;
}

const textOf = (result: { content: unknown }): string =>
  z
    .array(z.object({ type: z.string(), text: z.string().optional() }))
    .parse(result.content)
    .map((c) => c.text ?? "")
    .join("\n");

const pageShape = z.object({
  total: z.number(),
  next_cursor: z.string().nullable(),
  previous_total: z.number().nullable(),
  books: z.array(z.object({ book_id: z.number() })),
});

/** The next_cursor of a page; a page without one fails the test. */
const cursorOf = (result: { structuredContent?: unknown }): string => {
  const { next_cursor: cursor } = pageShape.parse(result.structuredContent);
  if (cursor === null) throw new Error("the page has no next_cursor");
  return cursor;
};

const bookIds = (result: { structuredContent?: unknown }): number[] =>
  pageShape.parse(result.structuredContent).books.map((b) => b.book_id);

describe("calibre_search_full_text with a cursor", () => {
  it("gives next_cursor in the text and in structuredContent when more Books match than the page shows", async () => {
    const client = await connect();
    const result = await client.callTool({
      name: "calibre_search_full_text",
      arguments: { query: "darcy", limit: 10 },
    });
    const { next_cursor: cursor, previous_total: previous } = pageShape.parse(result.structuredContent);
    expect(typeof cursor).toBe("string");
    expect(previous).toBeNull();
    expect(textOf(result)).toContain(`Next: cursor ${cursor}`);
    expect(parityGaps(result.structuredContent, textOf(result))).toEqual([]);
  });

  it("gives the next page from the cursor alone, and null next_cursor on the last", async () => {
    const client = await connect();
    const call = (args: { query?: string; cursor?: string; limit?: number }) =>
      client.callTool({ name: "calibre_search_full_text", arguments: args });
    const first = await call({ query: "darcy", limit: 10 });
    const second = await call({ cursor: cursorOf(first), limit: 10 });
    const third = await call({ cursor: cursorOf(second), limit: 10 });
    expect([first, second, third].map(bookIds)).toEqual([ids.slice(0, 10), ids.slice(10, 20), ids.slice(20)]);
    expect(pageShape.parse(third.structuredContent).next_cursor).toBeNull();
    expect(textOf(third)).toContain("This is the last page.");
    expect(parityGaps(third.structuredContent, textOf(third))).toEqual([]);
  });

  it("takes up to 50 Books a page", async () => {
    const client = await connect();
    const result = await client.callTool({
      name: "calibre_search_full_text",
      arguments: { query: "darcy", limit: 50 },
    });
    expect(bookIds(result)).toEqual(ids);
  });

  it("gives only the count for limit 0", async () => {
    const client = await connect();
    const result = await client.callTool({ name: "calibre_search_full_text", arguments: { query: "darcy", limit: 0 } });
    expect(result.isError).toBeFalsy();
    expect(pageShape.parse(result.structuredContent)).toEqual({
      total: 25,
      next_cursor: null,
      previous_total: null,
      books: [],
    });
    expect(textOf(result)).toContain("None listed for limit 0");
  });

  it("refuses the cursor of another tool, naming it and this tool", async () => {
    const client = await connect();
    const found = await client.callTool({ name: "calibre_find_books", arguments: { limit: 1 } });
    const cursor = z.object({ next_cursor: z.string() }).parse(found.structuredContent).next_cursor;
    const result = await client.callTool({ name: "calibre_search_full_text", arguments: { cursor } });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(/^\[invalid_cursor\] .*calibre_find_books.*calibre_search_full_text/);
  });

  it("refuses its own cursor given to another tool, naming this one", async () => {
    const client = await connect();
    const first = await client.callTool({ name: "calibre_search_full_text", arguments: { query: "darcy", limit: 10 } });
    const cursor = cursorOf(first);
    const result = await client.callTool({ name: "calibre_find_books", arguments: { cursor } });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain("calibre_search_full_text");
  });

  it("refuses a cursor of another query, and one with a different within", async () => {
    const client = await connect();
    const first = await client.callTool({ name: "calibre_search_full_text", arguments: { query: "darcy", limit: 10 } });
    const cursor = cursorOf(first);
    for (const other of [{ query: "pride" }, { within: "tags:cooking" }]) {
      const result = await client.callTool({ name: "calibre_search_full_text", arguments: { cursor, ...other } });
      expect(result.isError).toBe(true);
      expect(textOf(result)).toMatch(/^\[invalid_cursor\] .*different search/);
    }
  });

  it("tells a call with no query and no cursor to give one", async () => {
    const client = await connect();
    const result = await client.callTool({ name: "calibre_search_full_text", arguments: {} });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(/^\[invalid_input\] .*query/);
  });
});

describe("calibre_search_full_text without a query or a cursor", () => {
  it("says the query is what is missing, not within", async () => {
    const client = await connect();
    const result = await client.callTool({ name: "calibre_search_full_text", arguments: { limit: 5 } });
    expect(textOf(result)).toContain("needs a query");
  });
});
