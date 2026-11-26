// In-process: the real AppModule served by McpStdioServer over in-memory pipes, one client per era.
import { Injectable } from "@nestjs/common";
import { Tool } from "@nestjs/mcp";
import { afterEach, describe, expect, it } from "vitest";
import { connectStdio, type Connected, type Mode } from "./helpers.js";

const open: Connected[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
});

async function connect(mode: Mode, extra: Parameters<typeof connectStdio>[1] = []): Promise<Connected["client"]> {
  const connected = await connectStdio(mode, extra);
  open.push(connected);
  return connected.client;
}

describe.each([
  { mode: { pin: "2026-07-28" } as Mode, era: "modern", protocol: "2026-07-28" },
  { mode: "legacy" as Mode, era: "legacy", protocol: "2025-11-25" },
])("McpStdioServer, $era era", ({ mode, era, protocol }) => {
  it("negotiates the expected protocol revision", async () => {
    const client = await connect(mode);
    expect(client.getNegotiatedProtocolVersion()).toBe(protocol);
  });

  it("lists the registry's tools in registry order", async () => {
    const client = await connect(mode);
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual([
      "calibre_status",
      "calibre_list_libraries",
      "calibre_find_books",
      "calibre_get_book",
      "calibre_search_full_text",
      "calibre_read_book",
      "calibre_search_in_book",
      "calibre_get_book_outline",
    ]);
  });

  it("advertises calibre_status's output schema and read-only hints", async () => {
    const client = await connect(mode);
    const { tools } = await client.listTools();
    const status = tools.find((t) => t.name === "calibre_status");
    expect(status?.annotations).toMatchObject({ readOnlyHint: true, idempotentHint: true });
    expect(status?.outputSchema?.properties).toHaveProperty("protocolEra");
  });

  it("answers calibre_status with the connection's protocol era", async () => {
    const client = await connect(mode);
    const result = await client.callTool({ name: "calibre_status", arguments: {} });
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toMatchObject({ protocolEra: era });
  });
});

@Injectable()
class BoomTool {
  @Tool({ name: "boom", description: "Throws." })
  boom(): never {
    throw new Error("kaboom");
  }
}

describe("tool safety net", () => {
  it("turns a throwing handler into an [internal] isError result", async () => {
    const client = await connect({ pin: "2026-07-28" }, [BoomTool]);
    const result = await client.callTool({ name: "boom", arguments: {} });
    expect(result.isError).toBe(true);
    expect(result.content).toEqual([{ type: "text", text: expect.stringMatching(/^\[internal\] boom failed/) }]);
  });
});
