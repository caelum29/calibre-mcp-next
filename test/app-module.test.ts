// In-process: the real AppModule served by McpStdioServer over in-memory pipes, one client per era,
// and the module graph the Write gate picks.
import { Injectable } from "@nestjs/common";
import { Tool } from "@nestjs/mcp";
import { afterEach, describe, expect, it, vi } from "vitest";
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
import { connectStdio, fakeSettings, type Connected, type Mode } from "./helpers.js";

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
      "calibre_search_annotations",
      "calibre_search_notes",
      "calibre_list_category_items",
      "calibre_cover_board",
      "calibre_book_card",
      "calibre_open_book",
      "calibre_check_metadata",
      "calibre_find_isbn",
      "calibre_find_duplicates",
    ]);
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
    return Test.createTestingModule({ imports: [AppModule.forRoot({ ...fakeSettings, writeEnabled })] })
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

/** The tool names listed with CALIBRE_MCP_TOOLSETS set to `raw` (unset when undefined). */
async function listed(raw: string | undefined, writeEnabled = false): Promise<string[]> {
  const env = raw === undefined ? {} : { CALIBRE_MCP_TOOLSETS: raw };
  const settings = { ...fakeSettings, writeEnabled, toolsets: loadSettings(env).toolsets };
  const connected = await connectStdio({ pin: "2026-07-28" }, [], { settings });
  open.push(connected);
  return (await connected.client.listTools()).tools.map((t) => t.name);
}

// #178: CALIBRE_MCP_TOOLSETS picks which tool providers the Slice modules register, once per process.
describe("Toolsets (#178)", () => {
  const CORE = [
    "calibre_status",
    "calibre_list_libraries",
    "calibre_find_books",
    "calibre_get_book",
    "calibre_read_book",
  ];
  const APP_ONLY = ["calibre_cover_board", "calibre_book_card", "calibre_open_book"];
  const WRITE = [
    "calibre_add_books",
    "calibre_remove_books",
    "calibre_rename_category_item",
    "calibre_remove_category_item",
    "calibre_update_books",
    "calibre_update_book",
  ];

  it("lists all 11 model-facing Read tools, the 3 app-only ones, the Curation tool and the 6 Write tools when unset", async () => {
    const names = await listed(undefined, true);
    expect([names.length, names.filter((n) => WRITE.includes(n)).length]).toEqual([23, 6]);
  });

  it("lists only the 5 core tools and the 3 app-only ones for core", async () => {
    expect((await listed("core")).toSorted()).toEqual([...CORE, ...APP_ONLY].toSorted());
  });

  it("lists the 8 core and reading tools and the 3 app-only ones for core,reading, in registry order", async () => {
    expect(await listed("core,reading")).toEqual([
      "calibre_status",
      "calibre_list_libraries",
      "calibre_find_books",
      "calibre_get_book",
      "calibre_search_full_text",
      "calibre_read_book",
      "calibre_search_in_book",
      "calibre_get_book_outline",
      ...APP_ONLY,
    ]);
  });

  it("still lists the 5 core tools for reading alone", async () => {
    expect(await listed("reading")).toEqual(expect.arrayContaining(CORE));
  });

  it("lists the core tools, calibre_list_category_items and the app-only ones for browse", async () => {
    expect((await listed("browse")).toSorted()).toEqual(
      [...CORE, "calibre_list_category_items", ...APP_ONLY].toSorted(),
    );
  });

  it("lists the annotations tools for annotations", async () => {
    expect(await listed("annotations")).toEqual(
      expect.arrayContaining(["calibre_search_annotations", "calibre_search_notes"]),
    );
  });

  it("lists no write tool with the Write gate on but write left out", async () => {
    expect((await listed("core,reading", true)).filter((n) => WRITE.includes(n))).toEqual([]);
  });

  it("lists the write tools for write with the Write gate on", async () => {
    expect((await listed("write", true)).filter((n) => WRITE.includes(n))).toEqual(WRITE);
  });

  it("lists no write tool for write with the Write gate off", async () => {
    expect((await listed("write")).filter((n) => WRITE.includes(n))).toEqual([]);
  });

  it("stops startup for an unknown name, naming the valid ones", () => {
    vi.stubEnv("CALIBRE_MCP_TOOLSETS", "core,raeding");
    try {
      expect(() => AppModule.forRoot()).toThrow(/"raeding"\. Valid names: core, reading, browse/);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
