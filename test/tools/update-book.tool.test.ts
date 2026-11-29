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
      arguments: { id: 7, library: "test-library", identifiers: { isbn: "Y" } },
    });
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toEqual({
      libraryId: "test-library",
      bookId: 7,
      title: "A Christmas Carol",
      changed: [{ field: "identifiers", before: { isbn: "X", url: "U" }, after: { isbn: "Y", url: "U" } }],
      confirmedByReRead: false,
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
});
