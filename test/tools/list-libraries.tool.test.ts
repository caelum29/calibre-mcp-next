// Tool seam: calibre_list_libraries through the in-memory MCP client, over a FakeContentServer.
import { afterEach, describe, expect, it } from "vitest";
import { aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { connectStdio, type Connected } from "../helpers.js";

const open: Connected[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
});

async function connect(server: FakeContentServer): Promise<Connected["client"]> {
  const connected = await connectStdio({ pin: "2026-07-28" }, [], { server });
  open.push(connected);
  return connected.client;
}

function textOf(result: { content: { type: string; text?: string }[] }): string {
  return result.content.map((c) => (c.type === "text" ? (c.text ?? "") : "")).join("\n");
}

const twoLibraries = () =>
  new FakeContentServer({
    info: {
      libraries: [aLibrary({ id: "My_Books", name: "My Books" }), aLibrary({ id: "Work", name: "Work" })],
      defaultLibraryId: "My_Books",
    },
    bookCounts: { My_Books: 3000, Work: 40 },
  });

describe("calibre_list_libraries", () => {
  it("answers with one line per Library and the same IDs, names and counts in structuredContent", async () => {
    const client = await connect(twoLibraries());
    const result = await client.callTool({ name: "calibre_list_libraries", arguments: {} });
    expect(result.isError).toBeFalsy();
    const lines = textOf(result).split("\n");
    expect(lines).toContain("- My Books (Library ID My_Books) [default]: 3000 Books");
    expect(lines).toContain("- Work (Library ID Work): 40 Books");
    expect(textOf(result).match(/\[default\]/g)).toHaveLength(1);
    expect(result.structuredContent).toEqual({
      libraries: [
        { library_id: "My_Books", name: "My Books", is_default: true, book_count: 3000, custom_columns: [] },
        { library_id: "Work", name: "Work", is_default: false, book_count: 40, custom_columns: [] },
      ],
      unlisted_default: null,
    });
  });

  it("says unknown, in both channels, for a Library whose Custom columns could not be read (#399)", async () => {
    const server = twoLibraries();
    server.failCustomColumnsWith("Work", { code: "timeout", retryable: true, url: "http://x", attempts: 3 });
    const result = await (await connect(server)).callTool({ name: "calibre_list_libraries", arguments: {} });
    const lines = textOf(result).split("\n");
    expect(lines.slice(lines.indexOf("- Work (Library ID Work): 40 Books"))[1]).toBe("  Custom columns unknown");
    expect(result.structuredContent).toMatchObject({
      libraries: [{ custom_columns: [] }, { custom_columns: "unknown" }],
    });
  });

  it("answers an unreachable Content Server with an error result that says what to do", async () => {
    const server = twoLibraries();
    server.failWith({ code: "unreachable", retryable: true, url: "http://localhost:8080" });
    const client = await connect(server);
    const result = await client.callTool({ name: "calibre_list_libraries", arguments: {} });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(
      /^\[unreachable\] The Content Server at http:\/\/localhost:8080 is unreachable\. Start Calibre/,
    );
  });

  it("is always loaded, read-only and closed-world", async () => {
    const client = await connect(twoLibraries());
    const { tools } = await client.listTools();
    const tool = tools.find((t) => t.name === "calibre_list_libraries");
    expect(tool?._meta).toEqual({ "anthropic/alwaysLoad": true });
    expect(tool?.annotations).toEqual({
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    });
  });
});
