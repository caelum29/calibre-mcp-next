// The tool call line over the catalog (#120, ADR-0020): every scenario's line carries the Library ID
// its tool resolved and the Book ids it acted on, as the scenario states them. A tool hands these
// over itself (src/tools/kit/result.ts); nothing guesses them from the result's text or shape.
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { connectStdio, fakeSettings, type Connected } from "../helpers.js";
import { SCENARIOS } from "./scenarios.js";

const open: Connected[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
});

const PREFIX = "[calibre-mcp] ";
const toolCallLine = z.object({
  msg: z.literal("tool call"),
  meta: z.object({ libraryId: z.string().optional(), bookIds: z.array(z.union([z.number(), z.string()])).optional() }),
});

describe("the tool call line over the catalog", () => {
  it.each(SCENARIOS.map((s) => [`${s.tool}, ${s.title}`, s] as const))(
    "%s: names the resolved Library and the Books acted on",
    async (_, scenario) => {
      const lines: string[] = [];
      const connected = await connectStdio({ pin: "2026-07-28" }, [], {
        server: scenario.server(),
        settings: scenario.settings ?? fakeSettings,
        providerOverrides: scenario.ports?.() ?? [],
        logWriter: (line) => void lines.push(line),
      });
      open.push(connected);
      await connected.client.callTool({ name: scenario.tool, arguments: scenario.args });
      const ends = lines.flatMap((l) => {
        const parsed = toolCallLine.safeParse(JSON.parse(l.slice(PREFIX.length)));
        return parsed.success ? [parsed.data.meta] : [];
      });
      expect(ends).toEqual([scenario.logged]);
    },
  );
});
