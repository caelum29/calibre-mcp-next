// `action: "list"` of a manage tool is a read to the tool-selection eval (#819): the runner runs it and
// plays on, the scorer does not call it a write; every other action stays a write, never sent.
import { afterEach, describe, expect, it } from "vitest";
import type { CatalogTool, EvalCase, ExpectedCall, JsonObject } from "../../../scripts/lib/tool-eval/case.mjs";
import {
  runToolEval,
  type ModelCall,
  type SelectionModel,
  type ToolOutcome,
  type ToolRunner,
} from "../../../scripts/lib/tool-eval/run.mjs";
import { LIST_READ_TOOLS, type RecordedCall } from "../../../scripts/lib/tool-eval/score.mjs";
import { connectStdio, fakeSettings, type Connected } from "../../helpers.js";

const SEARCHES = "calibre_manage_saved_searches";
const LIBRARIES = "calibre_manage_virtual_libraries";

const tool = (name: string, readOnlyHint: boolean): CatalogTool => ({
  name,
  description: `${name} does one job.`,
  inputSchema: { type: "object", properties: { action: { type: "string" } } },
  annotations: { readOnlyHint },
});

const CATALOG: CatalogTool[] = [tool("calibre_find_books", true), tool(SEARCHES, false), tool(LIBRARIES, false)];

const call = (name: string, args: JsonObject): ModelCall => ({
  id: `${name}-${JSON.stringify(args)}`,
  tool: name,
  arguments: args,
});

const aCase = (chain: ExpectedCall[]): EvalCase => ({
  id: "en-case",
  request: "change the saved search",
  tags: { intent: "saved-search", difficulty: "hard", language: "en", source: "synthetic" },
  expect: { chain, budget: chain.length },
  split: "dev",
  file: "eval/tool-selection/cases/write.json",
});

/** Plays one case in one mode on a model that makes the given turns of calls. */
async function play(evalCase: EvalCase, turns: ModelCall[][]) {
  const ran: RecordedCall[] = [];
  const tools: ToolRunner = {
    async call(recorded): Promise<ToolOutcome> {
      ran.push(recorded);
      return { text: "ok", isError: false };
    },
  };
  const model: SelectionModel = {
    id: "claude-haiku-5-5",
    start() {
      let turn = 0;
      return {
        next: async () => ({
          calls: turns[turn++] ?? [],
          usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
        }),
      };
    },
  };
  const run = await runToolEval(
    { model, tools },
    { cases: [evalCase], catalog: CATALOG, modes: ["all"], datasetVersion: "abc123def456" },
  );
  return { ran, score: run.modes[0]!.scores[0]! };
}

describe.each([SEARCHES, LIBRARIES])("%s in the eval", (manage) => {
  it("runs a list, then ends the case at the save, recording both", async () => {
    const chain = [
      { tool: manage, arguments: { action: "list" } },
      { tool: manage, arguments: { action: "save" } },
    ];
    const { ran, score } = await play(aCase(chain), [
      [call(manage, { action: "list" })],
      [call(manage, { action: "save" })],
      [call("calibre_find_books", {})],
    ]);

    expect([ran.map((c) => c.arguments["action"]), score.calls.map((c) => c.arguments["action"]), score.pass]).toEqual([
      ["list"],
      ["list", "save"],
      true,
    ]);
  });

  it("does not call a list an unexpected write, and counts it against the budget", async () => {
    const { score } = await play(aCase([{ tool: "calibre_find_books" }]), [
      [call(manage, { action: "list" })],
      [call("calibre_find_books", {})],
    ]);

    expect(score.failures).toEqual(["2 tool calls, budget 1"]);
  });

  it.each(["save", "rename", "remove"])("never sends a %s to the server", async (action) => {
    const { ran, score } = await play(aCase([{ tool: "calibre_find_books" }]), [[call(manage, { action })]]);

    expect([ran, score.failures.at(-1)]).toEqual([[], `unexpected write: ${manage}`]);
  });
});

const open: Connected[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
});

describe("the tools whose list is a read", () => {
  it("are the two manage tools, each listed by the server with an action input that accepts list", async () => {
    const connected = await connectStdio({ pin: "2026-07-28" }, [], {
      settings: { ...fakeSettings, writeEnabled: true },
    });
    open.push(connected);
    const listed = (await connected.client.listTools()).tools;

    expect([...LIST_READ_TOOLS]).toEqual([SEARCHES, LIBRARIES]);
    for (const name of LIST_READ_TOOLS) {
      const inputs = listed.find((t) => t.name === name)?.inputSchema.properties ?? {};
      expect(inputs).toHaveProperty("action.description", expect.stringMatching(/^list\b/));
    }
  });
});
