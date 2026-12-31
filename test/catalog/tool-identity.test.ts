// The tool identity check (#178) over the shipped catalog, with the Write gate on so every tool is
// served, and over fixtures that break each link it checks.
import { Injectable } from "@nestjs/common";
import { Tool } from "@nestjs/mcp";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { CURSOR_KINDS } from "../../src/domain/kernel/cursor.js";
import { connectStdio, fakeSettings, type Connected } from "../helpers.js";
import { toolIdentityGaps } from "./tool-identity.js";

const open: Connected[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
});

async function served(extra: Parameters<typeof connectStdio>[1] = []) {
  const connected = await connectStdio({ pin: "2026-07-28" }, extra, {
    settings: { ...fakeSettings, writeEnabled: true },
  });
  open.push(connected);
  return (await connected.client.listTools()).tools;
}

@Injectable()
class PagedTool {
  @Tool({
    name: "calibre_fixture_paged",
    description: "Fixture.",
    inputSchema: z.object({ cursor: z.string().optional().describe("The next page.") }),
  })
  run(): string {
    return "fixture";
  }
}

describe("the shipped catalog's tool identity", () => {
  it("has no gap: every CursorKind is a served tool, and every cursor input has one", async () => {
    expect(toolIdentityGaps({ listed: await served(), cursorKinds: CURSOR_KINDS })).toEqual([]);
  });
});

describe("the tool identity check over broken fixtures", () => {
  it("fails a CursorKind that is not a served tool", async () => {
    const gaps = toolIdentityGaps({ listed: await served(), cursorKinds: [...CURSOR_KINDS, "calibre_find_book"] });
    expect(gaps).toEqual(["CURSOR_KINDS: calibre_find_book is not a registered tool"]);
  });

  it("fails a tool with a cursor input but no CursorKind", async () => {
    const gaps = toolIdentityGaps({ listed: await served([PagedTool]), cursorKinds: CURSOR_KINDS });
    expect(gaps).toEqual(["calibre_fixture_paged: has a cursor input but no CursorKind"]);
  });
});
