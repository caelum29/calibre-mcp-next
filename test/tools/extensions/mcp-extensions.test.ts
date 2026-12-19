// Extension seam (#298, ADR-0038): an SDK ServerExtension handed to the real AppModule is set up on
// every server instance McpStdioServer builds, so the client sees its capability and gets answers from
// its own method, on both eras. A setup that throws fails the connection and reaches the Server log.
import type { ServerExtension } from "@modelcontextprotocol/server";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { connectStdio, type Connected, type Mode } from "../../helpers.js";

// one Server log record, as an agent reads it (ADR-0020)
const LINE = z.object({ lvl: z.string(), msg: z.string() });

const ECHO_ID = "io.example/echo";
const ECHO_METHOD = "echo/say";
const EchoParams = z.object({ text: z.string() });
const EchoResult = z.object({ echoed: z.string() });

/** A test extension: advertises ECHO_ID and answers ECHO_METHOD. */
function echoExtension(): ServerExtension {
  return {
    id: ECHO_ID,
    setup: (ctx) => {
      ctx.capability({ shout: false });
      ctx.setRequestHandler(ECHO_METHOD, { params: EchoParams, result: EchoResult }, (params) => ({
        echoed: `echo: ${params.text}`,
      }));
    },
  };
}

/** An extension that only records the order its setup ran in. */
function recording(id: string, order: string[]): ServerExtension {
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
])("MCP extensions, $era era", ({ mode }) => {
  it("advertises the extension's capability under extensions", async () => {
    const client = await connect(mode, { extensions: [echoExtension()] });
    expect(client.getServerCapabilities()?.extensions).toEqual({ [ECHO_ID]: { shout: false } });
  });

  it("answers the extension's own method", async () => {
    const client = await connect(mode, { extensions: [echoExtension()] });
    const answer = await client.request({ method: ECHO_METHOD, params: { text: "hi" } }, EchoResult);
    expect(answer).toEqual({ echoed: "echo: hi" });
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

  it("advertises MCP Apps, Skills and the rejection log with the production list (#24, #738, #64)", async () => {
    const client = await connect(mode);
    expect(Object.keys(client.getServerCapabilities()?.extensions ?? {})).toEqual([
      "io.modelcontextprotocol/ui",
      "io.github.caelum29/skills",
      "io.modelcontextprotocol/skills",
      "io.github.caelum29/sdk-rejections",
    ]);
  });

  it("fails the connection when a setup throws, and logs the error", async () => {
    const lines: string[] = [];
    const boom: ServerExtension = {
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
    expect(records).toContainEqual(expect.objectContaining({ lvl: "error", msg: "MCP stdio error: no catalog" }));
  });
});
