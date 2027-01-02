// The journey cases end to end on a stub model (#975): each case runs 3 times in each mode, the runner
// stops it at its budget plus 3 calls, and the report gives passes, median calls and characters in a
// section of its own.
import { describe, expect, it } from "vitest";
import type { JsonObject } from "../../../scripts/lib/tool-eval/case.mjs";
import type { JourneyCase } from "../../../scripts/lib/tool-eval/journey-case.mjs";
import { renderReport } from "../../../scripts/lib/tool-eval/report.mjs";
import {
  runToolEval,
  type ModelSession,
  type SelectionModel,
  type ToolRunner,
} from "../../../scripts/lib/tool-eval/run.mjs";

const USAGE = { inputTokens: 1000, outputTokens: 100, cacheReadTokens: 0, cacheWriteTokens: 0 };

const CASE: JourneyCase = {
  id: "en-figure-label",
  request: "Show me Figure 2.2 from book 13.",
  tags: { intent: "figure", difficulty: "easy", language: "en", source: "synthetic" },
  expect: { kind: "figure", book: 13, labels: ["2.2"], pages: [], budget: 1 },
  file: "eval/tool-selection/query-accuracy/journeys.json",
};

const CATALOG = ["calibre_get_figures", "calibre_list_figures"].map((name) => ({
  name,
  description: `${name} reads.`,
  inputSchema: { type: "object" as const, properties: {} },
  annotations: { readOnlyHint: true },
}));

/** One tool per turn; `null` ends the run. Each started conversation takes the next script. */
function stubModel(scripts: string[][]): SelectionModel {
  let started = 0;
  return {
    id: "claude-haiku-5-5",
    start(): ModelSession {
      const script = scripts[started++] ?? [];
      let turn = 0;
      return {
        next: async () => {
          const tool = script[turn++];
          const calls = tool === undefined ? [] : [{ id: `${started}-${turn}`, tool, arguments: {} as JsonObject }];
          return { calls, usage: USAGE };
        },
      };
    },
  };
}

function stubTools() {
  const ran: string[] = [];
  const tools: ToolRunner = {
    async call({ tool }) {
      ran.push(tool);
      return {
        text: "ok",
        isError: false,
        structured: tool === "calibre_get_figures" ? { figures: [{ book_id: 13, label: "2.2", page: 36 }] } : {},
      };
    },
  };
  return { tools, ran };
}

const request = { cases: [], catalog: CATALOG, modes: ["deferred" as const], datasetVersion: "abc" };
const journeys = { cases: [CASE], datasetVersion: "f00d" };

describe("runToolEval: journey cases", () => {
  it("runs each case 3 times and reports passes and medians", async () => {
    const model = stubModel([["calibre_get_figures"], ["calibre_list_figures", "calibre_get_figures"], []]);
    const run = await runToolEval({ model, tools: stubTools().tools }, { ...request, journeys });
    const report = renderReport(run);

    expect(report).toContain("## Query accuracy, journeys: deferred");
    expect(report).toContain("| en-figure-label | 2/3 | 1 | 1 | 2 |");
    expect(report).toContain("- en-figure-label, run 3: no calibre_get_figures call (calls: none)");
    expect(run.modes).toEqual([]);
  });

  it("stops a run at its budget plus 3 calls, not running that call", async () => {
    const looping = Array.from({ length: 9 }, () => "calibre_list_figures");
    const { tools, ran } = stubTools();
    const run = await runToolEval({ model: stubModel([looping]), tools }, { ...request, journeys });

    // run 1: calls 1 to 3 ran, the 4th ended it; runs 2 and 3 called nothing
    expect([ran.length, run.journeys?.modes[0]?.scores[0]?.failures[0]]).toEqual([
      3,
      "run 1: no calibre_get_figures call (calls: calibre_list_figures ×4)",
    ]);
  });
});
