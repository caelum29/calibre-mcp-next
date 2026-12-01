// Extension seam (#298, ADR-0038): an MCP extension handed to the real AppModule is set up on every
// server instance McpStdioServer builds, so the client sees its capability and gets answers from its
// own method, on both eras. A setup that throws fails the connection and names the extension.
import type { McpExtension, McpServing } from "@nestjs/mcp";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { connectStdio, type Connected, type Mode } from "../../helpers.js";

// one Server log record, as an agent reads it (ADR-0020)
const LINE = z.object({ lvl: z.string(), msg: z.string() });

const ECHO_ID = "io.example/echo";
const ECHO_METHOD = "echo/say";
const EchoParams = z.object({ text: z.string() });
const EchoResult = z.object({ echoed: z.string() });

/** A test extension: advertises ECHO_ID and answers ECHO_METHOD, recording what each setup received. */
function echoExtension(seen: McpServing[] = []): McpExtension {
  return {
    id: ECHO_ID,
    setup: ({ server, serving }) => {
      seen.push({ ...serving });
      server.server.registerCapabilities({ extensions: { [ECHO_ID]: {} } });
      server.server.setRequestHandler(ECHO_METHOD, { params: EchoParams, result: EchoResult }, (params) => ({
        echoed: `echo: ${params.text}`,
      }));
    },
  };
}

/** An extension that only records the order its setup ran in. */
function recording(id: string, order: string[]): McpExtension {
  return { id, setup: () => void order.push(id) };
}

const open: Connected[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
});

async function connect(mode: Mode, ports: Parameters<typeof connectStdio>[2] = {}): Promise<Connected["client"]> {
  const connected = await connectStdio(mode, [], ports);
  open.push(connected);
  return connected.client;
}

describe.each([
  { mode: { pin: "2026-07-28" } as Mode, era: "modern" },
  { mode: "legacy" as Mode, era: "legacy" },
])("MCP extensions, $era era", ({ mode, era }) => {
  it("advertises the extension's capability under extensions", async () => {
    const client = await connect(mode, { extensions: [echoExtension()] });
    expect(client.getServerCapabilities()?.extensions).toEqual({ [ECHO_ID]: {} });
  });

  it("answers the extension's own method", async () => {
    const client = await connect(mode, { extensions: [echoExtension()] });
    const answer = await client.request({ method: ECHO_METHOD, params: { text: "hi" } }, EchoResult);
    expect(answer).toEqual({ echoed: "echo: hi" });
  });

  it("hands setup the server's era and the stdio transport", async () => {
    const seen: McpServing[] = [];
    await connect(mode, { extensions: [echoExtension(seen)] });
    expect(seen.at(-1)).toEqual({ era, transport: "stdio" });
  });

  it("still lists the tools beside the extension", async () => {
    const client = await connect(mode, { extensions: [echoExtension()] });
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toContain("calibre_status");
  });

  it("sets the extensions up in array order", async () => {
    const order: string[] = [];
    await connect(mode, { extensions: [recording("first", order), recording("second", order)] });
    expect(order.slice(-2)).toEqual(["first", "second"]);
  });

  it("advertises only MCP Apps with the production list (#24)", async () => {
    const client = await connect(mode);
    expect(Object.keys(client.getServerCapabilities()?.extensions ?? {})).toEqual(["io.modelcontextprotocol/ui"]);
  });

  it("fails the connection when a setup throws, and logs an error naming the extension", async () => {
    const lines: string[] = [];
    const boom: McpExtension = {
      id: "io.example/boom",
      setup: () => {
        throw new Error("no catalog");
      },
    };
    const listed = connectStdio(mode, [], { extensions: [boom], logWriter: (line) => void lines.push(line) }).then(
      async (connected) => {
        open.push(connected);
        return connected.client.listTools();
      },
    );
    await expect(listed).rejects.toThrow();
    const records = lines.map((line) => LINE.parse(JSON.parse(line.slice(line.indexOf("{")))));
    expect(records).toContainEqual(
      expect.objectContaining({ lvl: "error", msg: 'extension "io.example/boom" failed in setup: no catalog' }),
    );
  });
});
