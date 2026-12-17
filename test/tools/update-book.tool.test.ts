// Tool seam (#32): calibre_update_book through the in-memory MCP client over a FakeContentServer:
// one update whose every fact is in the text and in structuredContent (ADR-0010), and the tool
// absent from tools/list with the Write gate off (ADR-0009).
import { afterEach, describe, expect, it } from "vitest";
import { parityGaps } from "../catalog/channel-parity.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { connectStdio, fakeSettings, type Connected } from "../helpers.js";

const open: Connected[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
});

async function connect(server: FakeContentServer, writeEnabled: boolean): Promise<Connected["client"]> {
  const connected = await connectStdio({ pin: "2026-07-28" }, [], {
    server,
    settings: { ...fakeSettings, writeEnabled },
  });
  open.push(connected);
  return connected.client;
}

function textOf(result: { content: { type: string; text?: string }[] }): string {
  return result.content.map((c) => (c.type === "text" ? (c.text ?? "") : "")).join("\n");
}

const testLibrary = aLibrary({ id: "test-library", name: "test-library" });

function shelf(): FakeContentServer {
  const book7 = aBook({
    id: 7,
    title: "A Christmas Carol",
    authors: ["Charles Dickens"],
    identifiers: { isbn: "X", url: "U" },
  });
  return new FakeContentServer({
    info: { libraries: [testLibrary], defaultLibraryId: testLibrary.id },
    books: { [testLibrary.id]: [book7] },
  });
}

describe("calibre_update_book", () => {
  it("sets identifiers and reports the one changed Field in the text and in structuredContent", async () => {
    const client = await connect(shelf(), true);
    const result = await client.callTool({
      name: "calibre_update_book",
      arguments: { book_id: 7, library_id: "test-library", identifiers: { isbn: "Y" } },
    });
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toEqual({
      library_id: "test-library",
      book_id: 7,
      title: "A Christmas Carol",
      changed: [{ field: "identifiers", before: { isbn: "X", url: "U" }, after: { isbn: "Y", url: "U" } }],
      confirmed_by_reread: false,
    });
    expect(textOf(result)).toBe(
      [
        "Updated Book 7 in Library test-library: A Christmas Carol. Changed: identifiers.",
        '- identifiers: {"isbn":"X","url":"U"} → {"isbn":"Y","url":"U"}',
      ].join("\n"),
    );
    expect(parityGaps(result.structuredContent ?? {}, textOf(result))).toEqual([]);
  });

  it("is listed after the Read tools, with honest write annotations, when the Write gate is on", async () => {
    const { tools } = await (await connect(shelf(), true)).listTools();
    expect(tools.at(-1)?.name).toBe("calibre_update_book");
    expect(Object.keys(tools.at(-1)?.outputSchema?.properties ?? {})).toEqual([
      "library_id",
      "book_id",
      "title",
      "changed",
      "comments_removed",
      "lost_markup",
      "comments_columns",
      "confirmed_by_reread",
    ]);
    expect(tools.at(-1)?.outputSchema).toMatchObject({
      properties: { changed: { items: { properties: { field: {}, before: {}, after: {} } } } },
    });
    expect(tools.at(-1)?.annotations).toEqual({
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: false,
    });
  });

  it("is absent from tools/list when the Write gate is off", async () => {
    const { tools } = await (await connect(shelf(), false)).listTools();
    expect(tools.map((t) => t.name)).not.toContain("calibre_update_book");
  });
  it("takes tags and a rating as clients send them, a JSON string and a numeric string", async () => {
    const client = await connect(shelf(), true);
    const result = await client.callTool({
      name: "calibre_update_book",
      arguments: { book_id: "7", library_id: "test-library", tags: '["Classic", "Victorian"]', rating: "4.5" },
    });
    expect(result.structuredContent).toMatchObject({
      changed: [
        { field: "tags", before: [], after: ["Classic", "Victorian"] },
        { field: "rating", before: 0, after: 4.5 },
      ],
    });
  });

  it("sets the series position from series_index and reports it under that wire name", async () => {
    const client = await connect(shelf(), true);
    const result = await client.callTool({
      name: "calibre_update_book",
      arguments: { book_id: 7, library_id: "test-library", series: "Christmas Books", series_index: 1 },
    });
    expect(result.structuredContent).toMatchObject({
      changed: [
        { field: "series", before: null, after: "Christmas Books" },
        { field: "series_index", after: 1 },
      ],
    });
  });

  it("answers a call that sets no Field with invalid_input and what to pass", async () => {
    const client = await connect(shelf(), true);
    const result = await client.callTool({
      name: "calibre_update_book",
      arguments: { book_id: 7, library_id: "test-library" },
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe(
      "[invalid_input] The call sets no Field. Pass at least one Field to set, such as tags or identifiers.",
    );
  });

  it("answers an unknown custom column with the ones the Book has", async () => {
    const client = await connect(shelf(), true);
    const result = await client.callTool({
      name: "calibre_update_book",
      arguments: { book_id: 7, library_id: "test-library", custom_fields: { "#genre": "x" } },
    });
    expect(textOf(result)).toBe(
      "[invalid_input] The Book has no custom column #genre that this tool can set (long-text columns are left out). Its custom columns: none. Check the names with calibre_get_book.",
    );
  });

  it("rejects an empty title before the use-case runs", async () => {
    const client = await connect(shelf(), true);
    const result = await client.callTool({
      name: "calibre_update_book",
      arguments: { book_id: 7, library_id: "test-library", title: "" },
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(/^Input validation error: .*title/);
  });

  it("rejects identifiers that are not a map of scheme to value as invalid arguments, not an internal error (#421)", async () => {
    const client = await connect(shelf(), true);
    const result = await client.callTool({
      name: "calibre_update_book",
      arguments: { book_id: 7, library_id: "test-library", identifiers: ["isbn:9780132350884"] },
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(/^Input validation error: .*identifiers/);
  });
});
