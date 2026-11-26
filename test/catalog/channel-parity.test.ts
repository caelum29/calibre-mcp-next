// Channel parity (ADR-0010) over every listed tool: each scenario's structuredContent facts are in
// its text. The checker is also run on broken fixtures, which must fail and name the field.
import { Injectable } from "@nestjs/common";
import { Tool } from "@nestjs/mcp";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { toolOk } from "../../src/tools/result.js";
import type { ToolResult } from "../../src/tools/types.js";
import { connectStdio, fakeSettings, type Connected } from "../helpers.js";
import { parityGaps } from "./channel-parity.js";
import { SCENARIOS } from "./scenarios.js";

const open: Connected[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
});

async function connect(ports: Parameters<typeof connectStdio>[2], extra: Parameters<typeof connectStdio>[1] = []) {
  const connected = await connectStdio({ pin: "2026-07-28" }, extra, ports);
  open.push(connected);
  return connected.client;
}

const textOf = (content: unknown[]): string =>
  content.map((c) => (typeof c === "object" && c !== null && "text" in c ? String(c.text) : "")).join("\n");

@Injectable()
class HiddenBookIdTool {
  @Tool({
    name: "calibre_fixture_hidden_id",
    outputSchema: z.object({ books: z.array(z.object({ id: z.number(), title: z.string() })) }),
  })
  run(): ToolResult {
    return toolOk("Found 1 Book: Pride and Prejudice.", { books: [{ id: 146, title: "Pride and Prejudice" }] });
  }
}

describe("parityGaps", () => {
  it("passes when every string and number is in the text", () => {
    expect(
      parityGaps({ libraries: [{ id: "Work", count: 40, isDefault: false }] }, "- Work (Library ID Work): 40 Books"),
    ).toEqual([]);
  });

  it("names the path of a Book id the text never mentions", () => {
    expect(parityGaps({ books: [{ id: 146, title: "Emma" }] }, "Book 1460: Emma")).toEqual(["$.books[0].id 146"]);
  });

  it("matches strings as whole tokens and compares long free text on a prefix", () => {
    expect(parityGaps({ id: "Work" }, "Workshop")).toEqual(['$.id "Work"']);
    expect(parityGaps({ message: `${"x".repeat(60)}tail` }, `${"x".repeat(60)}…`)).toEqual([]);
  });
});

describe("channel parity over the catalog", () => {
  it("has a scenario for every listed tool", async () => {
    const client = await connect({ settings: { ...fakeSettings, writeEnabled: true } });
    const listed = (await client.listTools()).tools.map((t) => t.name);
    expect(listed.filter((name) => !SCENARIOS.some((s) => s.tool === name))).toEqual([]);
  });

  it.each(SCENARIOS.map((s) => [`${s.tool}, ${s.title}`, s] as const))(
    "%s: text carries structuredContent",
    async (_, scenario) => {
      const client = await connect({
        server: scenario.server(),
        settings: scenario.settings ?? fakeSettings,
        providerOverrides: scenario.ports?.() ?? [],
      });
      const result = await client.callTool({ name: scenario.tool, arguments: scenario.args });
      expect(parityGaps(result.structuredContent, textOf(result.content))).toEqual([]);
    },
  );

  it("fails a deliberately broken fixture tool whose Book id is only in structuredContent", async () => {
    const client = await connect({}, [HiddenBookIdTool]);
    const result = await client.callTool({ name: "calibre_fixture_hidden_id", arguments: {} });
    const gaps = parityGaps(result.structuredContent, textOf(result.content));
    expect(gaps.map((gap) => `calibre_fixture_hidden_id: ${gap}`)).toEqual([
      "calibre_fixture_hidden_id: $.books[0].id 146",
    ]);
  });
});
