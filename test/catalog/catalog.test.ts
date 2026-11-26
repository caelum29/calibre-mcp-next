// The shipped catalog passes the catalog lint (ADR-0008), with the Write gate off and on, and a
// deliberately broken fixture tool served by the real AppModule fails it. Reports the catalog size.
import { Injectable } from "@nestjs/common";
import { Tool } from "@nestjs/mcp";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { connectStdio, fakeSettings, type Connected } from "../helpers.js";
import { MAX_CATALOG_CHARS, catalogSize, lintCatalog } from "./catalog-lint.js";

const open: Connected[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
});

async function listTools(writeEnabled: boolean, extra: Parameters<typeof connectStdio>[1] = []) {
  const connected = await connectStdio({ pin: "2026-07-28" }, extra, { settings: { ...fakeSettings, writeEnabled } });
  open.push(connected);
  return (await connected.client.listTools()).tools;
}

@Injectable()
class UndocumentedParamTool {
  @Tool({
    name: "calibre_fixture_undocumented",
    title: "Fixture",
    description:
      "Find a fixture book. Use it in tests only. Not for real use: use calibre_list_libraries instead. Never fails.",
    inputSchema: z.object({ shelf: z.number() }),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  })
  run(): string {
    return "fixture";
  }
}

describe("the shipped catalog", () => {
  it.each([false, true])("passes the catalog lint with writes enabled: %s", async (writeEnabled) => {
    expect(lintCatalog(await listTools(writeEnabled)).map((v) => v.message)).toEqual([]);
  });

  it("stays under the catalog size cap, and reports its size", async ({ annotate }) => {
    const tools = await listTools(true);
    const size = catalogSize(tools);
    const report = `tools/list: ${tools.length} tools, ${size} chars (cap ${MAX_CATALOG_CHARS})`;
    // stderr, so the size shows in a plain CI log too; stdout belongs to the reporter.
    process.stderr.write(`catalog size: ${report}\n`);
    await annotate(report);
    expect(size).toBeLessThanOrEqual(MAX_CATALOG_CHARS);
  });

  it("marks the tools most sessions need as always loaded", async () => {
    const tools = await listTools(false);
    const always = tools.filter((t) => t._meta?.["anthropic/alwaysLoad"] === true).map((t) => t.name);
    expect(always).toEqual([
      "calibre_status",
      "calibre_list_libraries",
      "calibre_find_books",
      "calibre_get_book",
      "calibre_read_book",
    ]);
  });
});

describe("the catalog lint over a served tool", () => {
  it("fails a deliberately broken fixture tool, naming it and its parameter", async () => {
    const found = lintCatalog(await listTools(false, [UndocumentedParamTool]));
    expect(found.map((v) => v.message)).toEqual(['calibre_fixture_undocumented: parameter "shelf" has no description']);
  });
});
