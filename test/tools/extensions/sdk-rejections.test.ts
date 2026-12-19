// Extension seam (#64, ADR-0020): what the SDK refuses before or after the Nest callback reaches the
// Server log from the request itself, on both eras, and a refused result enters Recent errors.
import { Injectable } from "@nestjs/common";
import { Tool } from "@nestjs/mcp";
import { ProtocolError, type ServerExtension } from "@modelcontextprotocol/server";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { SERVER_LOG } from "../../../src/app/ports/log.js";
import { sdkRejectionsExtension } from "../../../src/tools/extensions/sdk-rejections.js";
import type { ToolResult } from "../../../src/tools/kit/types.js";
import { FakeServerLog } from "../../fakes/fake-server-log.js";
import { connectStdio, type Connected, type Mode } from "../../helpers.js";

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

@Injectable()
class EnumTool {
  @Tool({
    name: "test_enum",
    description: "Takes a number, an enum and free text.",
    inputSchema: z.object({ n: z.number(), mode: z.enum(["fast", "slow"]), note: z.string() }),
  })
  run(): ToolResult {
    return { content: [{ type: "text", text: "x" }] };
  }
}

@Injectable()
class WholeObjectTool {
  @Tool({
    name: "test_whole",
    description: "Refuses its arguments as a whole.",
    inputSchema: z.object({ a: z.string() }).refine(() => false, "Required"),
  })
  run(): ToolResult {
    return { content: [{ type: "text", text: "x" }] };
  }
}

@Injectable()
class QuotingTool {
  @Tool({ name: "test_quote", description: "Succeeds with a text worded like a refusal." })
  run(): ToolResult {
    return { content: [{ type: "text", text: "Input validation error: Invalid arguments for tool test_quote: a: b" }] };
  }
}

/** An extension inside the rejections one, whose tools/call middleware throws `error`. */
const throwing = (error: Error): ServerExtension => ({
  id: "io.example/throwing",
  setup: (ctx) =>
    ctx.use("tools/call", () => {
      throw error;
    }),
});

async function connect(mode: Mode, extra: Parameters<typeof connectStdio>[1] = []) {
  const raw: string[] = [];
  const connected = await connectStdio(mode, extra, { logWriter: (l) => void raw.push(l) });
  open.push(connected);
  const lines = (msg: string) =>
    raw.flatMap((l) => {
      const line = LINE.parse(JSON.parse(l.slice(PREFIX.length)));
      return line.msg === msg ? [line] : [];
    });
  return { client: connected.client, lines };
}

describe.each([
  { mode: { pin: "2026-07-28" } as Mode, era: "modern" },
  { mode: "legacy" as Mode, era: "legacy" },
])("SDK rejections in the Server log, $era era", ({ mode }) => {
  it("logs arguments the SDK refuses, with the schema error path and the arguments summary", async () => {
    const { client, lines } = await connect(mode);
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

  it("summarises the arguments as sent, with the tool's enum values verbatim", async () => {
    const { client, lines } = await connect(mode, [EnumTool]);
    await client.callTool({ name: "test_enum", arguments: { n: "x", mode: "fast", note: "free text" } });
    expect(lines("arguments rejected").map((l) => l.meta?.["args"])).toEqual([
      { n: "[text, 1 chars]", mode: "fast", note: "[text, 9 chars]" },
    ]);
  });

  it("gives a refusal with no path an empty path and the whole message", async () => {
    const { client, lines } = await connect(mode, [WholeObjectTool]);
    await client.callTool({ name: "test_whole", arguments: { a: "b" } });
    expect(lines("arguments rejected").map((l) => [l.meta?.["path"], l.meta?.["error"]])).toEqual([["", "Required"]]);
  });

  it("logs a result the SDK refuses at error, and Recent errors shows it as internal", async () => {
    const { client, lines } = await connect(mode, [BadOutTool]);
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

  it("logs a call to an unknown tool once, and the client still gets the SDK's error", async () => {
    const { client, lines } = await connect(mode);
    await expect(client.callTool({ name: "no_such_tool", arguments: {} })).rejects.toThrow(/not found/);
    expect(lines("unknown tool").map((l) => [l.lvl, l.meta])).toEqual([
      ["warn", { tool: "no_such_tool", rpcId: expect.any(Number) }],
    ]);
  });
});

// Silence and safety of the same middleware: nothing about our own answers, and a log that fails
// never changes what the client gets.
describe("SDK rejections, what stays unsaid", () => {
  const MODERN: Mode = { pin: "2026-07-28" };
  const REJECTIONS = ["arguments rejected", "result rejected", "unknown tool"];

  it("says nothing about a result or an error of our own", async () => {
    const { client, lines } = await connect(MODERN);
    await client.callTool({ name: "calibre_status", arguments: {} });
    const missing = await client.callTool({ name: "calibre_get_book", arguments: { book_id: 9999 } });
    expect(missing.isError).toBe(true);
    expect(REJECTIONS.flatMap(lines)).toEqual([]);
  });

  it("still answers with the SDK's refusal when the log throws", async () => {
    const log = new FakeServerLog();
    log.argumentsRejected = () => {
      throw new Error("disk full");
    };
    const connected = await connectStdio(MODERN, [], { providerOverrides: [{ token: SERVER_LOG, value: log }] });
    open.push(connected);
    const result = await connected.client.callTool({ name: "calibre_find_books", arguments: { query: 123 } });
    expect([result.isError, JSON.stringify(result.content)]).toEqual([
      true,
      expect.stringContaining("Input validation error: Invalid arguments for tool calibre_find_books: query"),
    ]);
  });

  // What is left of the `invalid frame` event: the SDK reports a JSON line that is not JSON-RPC itself.
  // It skips a line that is not JSON without a word (ReadBuffer in @modelcontextprotocol/server).
  it("leaves a JSON line that is not JSON-RPC to the MCP stdio error record", async () => {
    const raw: string[] = [];
    const connected = await connectStdio(MODERN, [], { logWriter: (l) => void raw.push(l) });
    open.push(connected);
    connected.writeRaw('{"hello":1}\n');
    await connected.client.callTool({ name: "calibre_status", arguments: {} }); // lets the line pass first
    const records = raw.map((l) => LINE.parse(JSON.parse(l.slice(PREFIX.length))));
    const levels = records.flatMap((r) => (r.msg.startsWith("MCP stdio error: ") ? [r.lvl] : []));
    expect(levels).toEqual(["error"]);
  });

  it("says nothing about a success whose text is worded like a refusal", async () => {
    const { client, lines } = await connect(MODERN, [QuotingTool]);
    await client.callTool({ name: "test_quote", arguments: {} });
    expect(REJECTIONS.flatMap(lines)).toEqual([]);
  });

  // on a legacy connection the client sends no params at all; a 2026-07-28 one adds its envelope
  it("says nothing about a call without params, and leaves the SDK's answer alone", async () => {
    const { client, lines } = await connect("legacy");
    await expect(client.request({ method: "tools/call" }, z.object({}))).rejects.toMatchObject({ code: -32_602 });
    expect(REJECTIONS.flatMap(lines)).toEqual([]);
  });

  it.each([
    ["another protocol error of the same code", new ProtocolError(-32_602, "Tool calibre_status disabled")],
    ["the same words under another code", new ProtocolError(-32_603, "Tool calibre_status not found")],
    ["a plain error carrying both", Object.assign(new Error("Tool calibre_status not found"), { code: -32_602 })],
  ])("reports no unknown tool for %s", async (_name, error) => {
    const log = new FakeServerLog();
    const rejections = sdkRejectionsExtension({ log: () => log, schemas: () => ({ enumKeys: () => new Set() }) });
    const connected = await connectStdio(MODERN, [], { extensions: [rejections, throwing(error)] });
    open.push(connected);
    await expect(connected.client.callTool({ name: "calibre_status", arguments: {} })).rejects.toThrow();
    expect(log.rejections).toEqual([]);
  });
});
