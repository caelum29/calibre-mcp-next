// In-process: the real AppModule served by McpStdioServer over in-memory pipes, one client per era,
// and the module graph the Write gate picks.
import { Injectable } from "@nestjs/common";
import { Tool } from "@nestjs/mcp";
import { afterEach, describe, expect, it } from "vitest";
import { Test } from "@nestjs/testing";
import { createJsonlLog } from "../src/adapters/log/jsonl-log.js";
import { AppModule } from "../src/app.module.js";
import { CONTENT_SERVER_WRITES, type ContentServerWrites } from "../src/app/ports/content-server.js";
import { SERVER_LOG } from "../src/app/ports/log.js";
import { UPDATE_BOOK, type UpdateBook } from "../src/app/update-book.js";
import { ADD_BOOKS, type AddBooks } from "../src/app/add-books.js";
import { METADATA_READER } from "../src/app/ports/converters.js";
import { LOCAL_FILES, type LocalFiles } from "../src/app/ports/local-files.js";
import { WriteModule } from "../src/write.module.js";
import { loadSettings } from "../src/adapters/runtime/env-settings.js";
import {
  curationToolProviders,
  figuresToolProviders,
  toolProviders,
  writeToolProviders,
} from "../src/tools/pipeline/registry.js";
import { toolNamesOf } from "./catalog/tool-identity.js";
import { aLoadedRuntime, connectStdio, fakeSettings, type Connected, type Mode } from "./helpers.js";

// Expected names come from the registry, so a new tool needs no edit here.
const UNGATED = [...toolProviders, ...figuresToolProviders, ...curationToolProviders];
const SHIPPED = [...UNGATED, ...writeToolProviders];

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
    expect(tools.map((t) => t.name)).toEqual(UNGATED.flatMap(toolNamesOf));
  });

  it("advertises calibre_status's output schema and read-only hints", async () => {
    const client = await connect(mode);
    const { tools } = await client.listTools();
    const status = tools.find((t) => t.name === "calibre_status");
    expect(status?.annotations).toMatchObject({ readOnlyHint: true, idempotentHint: true });
    expect(status?.outputSchema?.properties).toHaveProperty("protocol_era");
  });

  it("answers calibre_status with the connection's protocol era", async () => {
    const client = await connect(mode);
    const result = await client.callTool({ name: "calibre_status", arguments: {} });
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toMatchObject({ protocol_era: era });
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

describe("Write gate (ADR-0009)", () => {
  // A silent Server log: the process logger would write logs/ into the Data directory (#69).
  const silentLog = createJsonlLog({
    write: () => undefined,
    now: () => new Date(0),
    pid: 1,
    home: "",
    logLevel: "error",
  });

  async function graph(writeEnabled: boolean) {
    return Test.createTestingModule({
      imports: [AppModule.forRoot(aLoadedRuntime({ settings: { ...fakeSettings, writeEnabled } }))],
    })
      .overrideProvider(SERVER_LOG)
      .useValue(silentLog)
      .compile();
  }

  it("leaves the Write module and the write port out of the graph with the gate off", async () => {
    const moduleRef = await graph(false);
    expect(() => moduleRef.get(WriteModule)).toThrow();
    expect(() => moduleRef.get<ContentServerWrites>(CONTENT_SERVER_WRITES)).toThrow();
    expect(() => moduleRef.get<UpdateBook>(UPDATE_BOOK)).toThrow();
    await moduleRef.close();
  });

  it("leaves calibre_add_books, the add roots and the metadata reader out with the gate off (#33)", async () => {
    const moduleRef = await graph(false);
    expect(
      [
        () => moduleRef.get<AddBooks>(ADD_BOOKS),
        () => moduleRef.get<LocalFiles>(LOCAL_FILES),
        () => moduleRef.get<object>(METADATA_READER),
      ].filter((get) => {
        try {
          get();
          return true;
        } catch {
          return false;
        }
      }),
    ).toEqual([]);
    await moduleRef.close();
  });

  it("binds calibre_add_books over the add roots with the gate on (#33)", async () => {
    const moduleRef = await graph(true);
    expect([typeof moduleRef.get<AddBooks>(ADD_BOOKS), typeof moduleRef.get<LocalFiles>(LOCAL_FILES).open]).toEqual([
      "function",
      "function",
    ]);
    await moduleRef.close();
  });

  it("binds the write port and the Write use-cases with the gate on", async () => {
    const moduleRef = await graph(true);
    expect(typeof moduleRef.get<UpdateBook>(UPDATE_BOOK)).toBe("function");
    expect(typeof moduleRef.get<ContentServerWrites>(CONTENT_SERVER_WRITES).setFields).toBe("function");
    await moduleRef.close();
  });
});

/** tools/list on the settings a server loads from `env`. */
async function listedFor(env: NodeJS.ProcessEnv): Promise<string[]> {
  const connected = await connectStdio({ pin: "2026-07-28" }, [], { settings: loadSettings(env) });
  open.push(connected);
  return (await connected.client.listTools()).tools.map((t) => t.name);
}

// ADR-0064: the Write gate is the one setting that changes tools/list
describe.each([
  { gate: "off", env: {}, names: UNGATED.flatMap(toolNamesOf) },
  { gate: "on", env: { CALIBRE_MCP_ENABLE_WRITE: "1" }, names: SHIPPED.flatMap(toolNamesOf) },
])("tools/list with the Write gate $gate", ({ env, names }) => {
  it("is every tool the gate lists, in registry order, whatever CALIBRE_MCP_TOOLSETS says", async () => {
    expect(await listedFor({ ...env, CALIBRE_MCP_TOOLSETS: "core,reading,curation" })).toEqual(names);
  });
});
