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
    expect(tools.map((t) => t.name)).toEqual(["ping"]);
  });

  it("advertises ping's output schema and read-only hints", async () => {
    const client = await connect(mode);
    const { tools } = await client.listTools();
    const pingTool = tools.find((t) => t.name === "ping");
    expect(pingTool?.annotations).toMatchObject({ readOnlyHint: true, idempotentHint: true });
    expect(pingTool?.outputSchema?.properties).toHaveProperty("protocolEra");
  });

  it("answers ping with text and matching structured content", async () => {
    const client = await connect(mode);
    const result = await client.callTool({ name: "ping", arguments: {} });
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toMatchObject({ ok: true, version: "1.2.3", protocolEra: era });
    expect(result.content).toEqual([{ type: "text", text: expect.stringContaining(`protocol era ${era}`) }]);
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
