// The Write gate is the only setting that changes tools/list (ADR-0064), so with it off a result that
// names a write tool, which the model cannot find, must also name the setting that lists it. Runs every
// scenario of the other tools, and a fixture tool that must fail.
import { Injectable } from "@nestjs/common";
import { Tool } from "@nestjs/mcp";
import { afterEach, describe, expect, it } from "vitest";
import { writeToolProviders } from "../../src/tools/pipeline/registry.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { connectStdio, fakeSettings, type Connected } from "../helpers.js";
import { SCENARIOS, type Scenario } from "./scenarios.js";
import { toolNamesOf } from "./tool-identity.js";
import { writeNamesWithoutGate } from "./tool-names.js";

const WRITE_TOOLS = new Set(writeToolProviders.flatMap(toolNamesOf));

const open: Connected[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
});

/** The whole result, both channels, of the scenario's call with the Write gate off. */
async function answer(scenario: Scenario, extra: Parameters<typeof connectStdio>[1] = []): Promise<string> {
  const connected = await connectStdio({ pin: "2026-07-28" }, extra, {
    server: scenario.server(),
    settings: { ...(scenario.settings ?? fakeSettings), writeEnabled: false },
    providerOverrides: scenario.ports?.() ?? [],
  });
  open.push(connected);
  return JSON.stringify(await connected.client.callTool({ name: scenario.tool, arguments: scenario.args }));
}

@Injectable()
class PointingTool {
  @Tool({ name: "calibre_fixture_pointing", description: "Fixture." })
  run(): string {
    return "Merge the two with calibre_merge_books.";
  }
}

const POINTING: Scenario = {
  title: "fixture",
  tool: "calibre_fixture_pointing",
  args: {},
  server: () => new FakeContentServer(),
  logged: {},
};

describe("a write tool named with the Write gate off", () => {
  const unlisted = SCENARIOS.filter((scenario) => !WRITE_TOOLS.has(scenario.tool));

  it.each(unlisted.map((s) => [`${s.tool}, ${s.title}`, s] as const))(
    "%s: comes with the setting that lists it",
    async (_, scenario) => {
      expect(writeNamesWithoutGate(scenario.tool, await answer(scenario), WRITE_TOOLS)).toEqual([]);
    },
  );

  it("fails a fixture tool whose result names one and not the setting", async () => {
    const result = await answer(POINTING, [PointingTool]);
    expect(writeNamesWithoutGate(POINTING.tool, result, WRITE_TOOLS)).toEqual([
      "calibre_fixture_pointing: names calibre_merge_books with the Write gate off, where it is not listed; name CALIBRE_MCP_ENABLE_WRITE in the same result",
    ]);
  });

  it("passes a result that names the setting too", () => {
    const result = "calibre_merge_books is listed with CALIBRE_MCP_ENABLE_WRITE=1";
    expect(writeNamesWithoutGate("calibre_status", result, WRITE_TOOLS)).toEqual([]);
  });
});
