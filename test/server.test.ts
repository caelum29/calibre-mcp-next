// In-process: the real serveStdio entry over an in-memory transport pair, one client per era.
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { afterEach, describe, expect, it } from "vitest";
import type { Logger } from "../src/logging.js";
import { createServerFactory } from "../src/server.js";
import { allTools } from "../src/tools/registry.js";
import type { ToolDescriptor } from "../src/tools/types.js";
import { fakeRuntime, memoryLogger } from "./helpers.js";

type Mode = "legacy" | { pin: string };

const closers: (() => Promise<void>)[] = [];
afterEach(async () => {
  await Promise.all(closers.splice(0).map((close) => close()));
});

async function connect(mode: Mode, options: { log?: Logger; tools?: ToolDescriptor[] } = {}): Promise<Client> {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const log = options.log ?? memoryLogger();
  const factory = createServerFactory({
    log,
    deps: { runtime: fakeRuntime },
    ...(options.tools && { tools: options.tools }),
  });
  const handle = serveStdio(factory, {
    legacy: "serve",
    transport: serverSide,
  });
  const client = new Client({ name: "test", version: "0" }, { versionNegotiation: { mode } });
  await client.connect(clientSide);
  closers.push(
    () => client.close(),
    () => handle.close(),
  );
  return client;
}

describe.each([
  { mode: { pin: "2026-07-28" } as Mode, era: "modern", protocol: "2026-07-28" },
  { mode: "legacy" as Mode, era: "legacy", protocol: "2025-11-25" },
])("serveStdio, $era era", ({ mode, era, protocol }) => {
  it("negotiates the expected protocol revision", async () => {
    const client = await connect(mode);
    expect(client.getNegotiatedProtocolVersion()).toBe(protocol);
  });

  it("lists the registry's tools in registry order", async () => {
    const client = await connect(mode);
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual(allTools.map((t) => t.name));
  });

  it("answers ping with text and matching structured content", async () => {
    const client = await connect(mode);
    const result = await client.callTool({ name: "ping", arguments: {} });
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toMatchObject({ ok: true, version: "1.2.3", protocolEra: era });
    expect(result.content).toEqual([{ type: "text", text: expect.stringContaining(`protocol era ${era}`) }]);
  });
});

describe("registration seam", () => {
  it("turns a throwing handler into an isError result and logs it", async () => {
    const throwing: ToolDescriptor = {
      name: "boom",
      title: "Boom",
      description: "Throws.",
      inputSchema: {},
      annotations: {},
      handler: () => Promise.reject(new Error("kaboom")),
    };
    const log = memoryLogger();
    const client = await connect({ pin: "2026-07-28" }, { log, tools: [throwing] });
    const result = await client.callTool({ name: "boom", arguments: {} });
    expect(result.isError).toBe(true);
    expect(result.content).toEqual([{ type: "text", text: expect.stringMatching(/^\[internal\] boom failed/) }]);
    expect(log.lines).toContain("error tool threw");
  });
});
