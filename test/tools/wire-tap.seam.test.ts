// Tool seam for #72: with the wire tap on the in-memory pipes, as main.ts applies it, what the SDK
// refuses before or after the Nest callback reaches the Server log, and a refused result enters
// Recent errors as internal.
import { Injectable } from "@nestjs/common";
import { Tool } from "@nestjs/mcp";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import type { ToolResult } from "../../src/tools/kit/types.js";
import { connectStdio, type Connected } from "../helpers.js";

const PREFIX = "[calibre-mcp] ";
const LINE = z.object({ lvl: z.string(), msg: z.string(), meta: z.record(z.string(), z.json()).optional() });

const open: Connected[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
});

@Injectable()
class BadOutTool {
  @Tool({ name: "test_bad_out", description: "Breaks its output schema.", outputSchema: z.object({ n: z.number() }) })
  run(): ToolResult {
    return { content: [{ type: "text", text: "x" }], structuredContent: { n: "nope" } };
  }
}

async function connect(extra: Parameters<typeof connectStdio>[1] = []) {
  const raw: string[] = [];
  const connected = await connectStdio({ pin: "2026-07-28" }, extra, { tap: true, logWriter: (l) => void raw.push(l) });
  open.push(connected);
  const lines = (msg: string) =>
    raw.flatMap((l) => {
      const line = LINE.parse(JSON.parse(l.slice(PREFIX.length)));
      return line.msg === msg ? [line] : [];
    });
  return { connected, client: connected.client, lines };
}

describe("the wire tap", () => {
  it("logs arguments the SDK refuses, with the schema error path and the arguments summary", async () => {
    const { client, lines } = await connect();
    const result = await client.callTool({ name: "calibre_find_books", arguments: { query: 123 } });
    expect(result.isError).toBe(true);
    expect(lines("arguments rejected")).toEqual([
      {
        lvl: "warn",
        msg: "arguments rejected",
        meta: {
          tool: "calibre_find_books",
          rpcId: expect.any(Number),
          path: "query",
          error: "Invalid input: expected string, received number",
          args: { query: 123 },
        },
      },
    ]);
  });

  it("logs a result the SDK refuses at error, and Recent errors shows it as internal", async () => {
    const { client, lines } = await connect([BadOutTool]);
    await client.callTool({ name: "test_bad_out", arguments: {} });
    expect(lines("result rejected").map((l) => [l.lvl, l.meta?.["tool"], l.meta?.["path"]])).toEqual([
      ["error", "test_bad_out", "n"],
    ]);
    const status = await client.callTool({ name: "calibre_status", arguments: {} });
    const serverLog = z
      .object({ server_log: z.object({ recent_errors: z.array(z.json()) }) })
      .parse(status.structuredContent);
    expect(serverLog.server_log.recent_errors).toMatchObject([
      { tool: "test_bad_out", error_code: "internal", count: 1 },
    ]);
  });

  it("logs a call to an unknown tool once", async () => {
    const { client, lines } = await connect();
    await expect(client.callTool({ name: "no_such_tool", arguments: {} })).rejects.toThrow(/not found/);
    expect(lines("unknown tool").map((l) => l.meta)).toEqual([{ tool: "no_such_tool", rpcId: expect.any(Number) }]);
  });

  it("logs a frame that is not JSON-RPC once, by its size", async () => {
    const { connected, client, lines } = await connect();
    connected.writeRaw("this is not json\n");
    await client.callTool({ name: "calibre_status", arguments: {} }); // lets the frame pass first
    expect(lines("invalid frame").map((l) => l.meta)).toEqual([{ from: "client", chars: 16 }]);
  });
});
