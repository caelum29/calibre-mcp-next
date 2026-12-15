// The detail cases end to end on a stub model (#660): the runner plays them in the modes asked for,
// scores the final answer text and splits the characters per tool name, and reports them in their own
// section ("Query accuracy, detail"). The Book-set cases' totals and the tool-selection report stay as
// they were, and detail cases read nothing live.
import { describe, expect, it } from "vitest";
import type { AccuracyCase, DetailCase } from "../../../scripts/lib/tool-eval/accuracy-case.mjs";
import type { BookSet } from "../../../scripts/lib/tool-eval/accuracy-score.mjs";
import type { CatalogTool, EvalCase, JsonObject } from "../../../scripts/lib/tool-eval/case.mjs";
import { renderReport } from "../../../scripts/lib/tool-eval/report.mjs";
import {
  runToolEval,
  type AccuracyPorts,
  type ModelCall,
  type ModelSession,
  type SelectionModel,
  type ToolEvalRequest,
  type ToolOutcome,
  type ToolRunner,
  type Usage,
} from "../../../scripts/lib/tool-eval/run.mjs";
import type { RecordedCall } from "../../../scripts/lib/tool-eval/score.mjs";

const read = (name: string): CatalogTool => ({
  name,
  description: `${name} reads.`,
  inputSchema: { type: "object", properties: { query: { type: "string" } } },
  annotations: { readOnlyHint: true },
});

const CATALOG: CatalogTool[] = [
  read("calibre_find_books"),
  read("calibre_get_book"),
  { ...read("calibre_remove_books"), annotations: { readOnlyHint: false } },
];

const TAGS = { intent: "ratings", difficulty: "medium", language: "en", source: "synthetic" } as const;
const FILE = "eval/tool-selection/query-accuracy/detail.json";

const RATINGS: DetailCase = {
  id: "en-detail-ratings",
  request: "What rating did each Sherlock Holmes book get?",
  tags: TAGS,
  expect: { facts: ["Memoirs", "5"], budget: 4 },
  file: FILE,
};
const TAGS_CASE: DetailCase = {
  id: "uk-detail-tags",
  request: "Які теги має The Time Machine?",
  tags: { ...TAGS, language: "uk" },
  expect: { facts: ["Statistics"], budget: 2 },
  file: FILE,
};
const SERIES: AccuracyCase = {
  id: "en-qa-series",
  request: "Every Sherlock Holmes book",
  tags: TAGS,
  expect: { kind: "reference", reference: 'series:"=Sherlock Holmes"', budget: 3 },
  file: "eval/tool-selection/query-accuracy/find.json",
};
const FIND: EvalCase = {
  id: "uk-find",
  request: "знайди книги Толкіна",
  tags: { intent: "find", difficulty: "easy", language: "uk", source: "synthetic" },
  expect: { chain: [{ tool: "calibre_find_books" }] },
  split: "dev",
  file: "eval/tool-selection/cases/x.json",
};

const USAGE: Usage = { inputTokens: 1000, outputTokens: 100, cacheReadTokens: 2000, cacheWriteTokens: 0 };
const call = (tool: string, args: JsonObject = {}): ModelCall => ({
  id: `${tool}-${JSON.stringify(args)}`,
  tool,
  arguments: args,
});

/** A model that makes fixed turns of calls per request, then answers with fixed text. */
class StubModel implements SelectionModel {
  readonly id = "claude-haiku-5-5";

  constructor(private readonly plans: Record<string, { turns: ModelCall[][]; answer?: string }>) {}

  start(conversation: { request: string }): ModelSession {
    const plan = this.plans[conversation.request] ?? { turns: [] };
    let turn = 0;
    return {
      next: async () => {
        const calls = plan.turns[turn] ?? [];
        turn += 1;
        return { calls, usage: USAGE, ...(calls.length === 0 && plan.answer !== undefined && { text: plan.answer }) };
      },
    };
  }
}

/** A tool runner that answers every read with its name and records the calls it ran. */
class StubTools implements ToolRunner {
  readonly ran: RecordedCall[] = [];
  async call(recorded: RecordedCall): Promise<ToolOutcome> {
    this.ran.push(recorded);
    return { text: `${recorded.tool} result`, isError: false };
  }
}

/** Live ports that fail the test when a detail case reads from them. */
const NO_LIVE_READS: AccuracyPorts = {
  async reference(): Promise<BookSet> {
    throw new Error("a detail case read a reference");
  },
  async answer(): Promise<BookSet> {
    throw new Error("a detail case re-ran an answer");
  },
};

const PLANS = {
  // 3 calls in two turns: "calibre_find_books result" is 25 characters, "calibre_get_book result" 23
  [RATINGS.request]: {
    turns: [
      [call("calibre_find_books", { query: "series:Holmes" }), call("calibre_get_book"), call("calibre_get_book")],
    ],
    answer: "The Memoirs of Sherlock Holmes got 5 stars; so did the Adventures.",
  },
  [TAGS_CASE.request]: { turns: [[call("calibre_find_books", { query: "Time Machine" })]], answer: "Fiction, Classic" },
};

function request(over: Partial<ToolEvalRequest> = {}): ToolEvalRequest {
  return {
    cases: [],
    catalog: CATALOG,
    modes: ["deferred"],
    datasetVersion: "abc123def456",
    detail: { cases: [RATINGS, TAGS_CASE], datasetVersion: "0123456789ab" },
    ...over,
  };
}

describe("runToolEval: detail cases", () => {
  it("scores the final answer text, the calls and the characters, and splits the characters per tool", async () => {
    const run = await runToolEval({ model: new StubModel(PLANS), tools: new StubTools() }, request());
    const scores = run.detail?.modes[0]?.scores;

    expect(scores?.map((s) => [s.caseId, s.success, s.failure, s.calls, s.characters, s.byTool])).toEqual([
      [
        "en-detail-ratings",
        true,
        undefined,
        3,
        71,
        [
          { tool: "calibre_get_book", characters: 46 },
          { tool: "calibre_find_books", characters: 25 },
        ],
      ],
      ["uk-detail-tags", false, 'missing "Statistics"', 1, 25, [{ tool: "calibre_find_books", characters: 25 }]],
    ]);
  });

  it("sums the successes, calls and characters per mode", async () => {
    const run = await runToolEval({ model: new StubModel(PLANS), tools: new StubTools() }, request());

    expect(run.detail?.modes[0]?.totals).toEqual({ succeeded: 1, total: 2, calls: 4, characters: 96 });
  });

  it("plays the cases in every mode asked for", async () => {
    const run = await runToolEval(
      { model: new StubModel(PLANS), tools: new StubTools() },
      request({ modes: ["all", "deferred"] }),
    );

    expect(run.detail?.modes.map((m) => [m.mode, m.totals.succeeded])).toEqual([
      ["all", 1],
      ["deferred", 1],
    ]);
  });

  it("stops a model one call past the case's budget and reads the answer text of what it said then", async () => {
    const forever = Array.from({ length: 20 }, () => [call("calibre_get_book")]);
    const tools = new StubTools();
    const run = await runToolEval(
      { model: new StubModel({ [TAGS_CASE.request]: { turns: forever, answer: "Statistics" } }), tools },
      request({ detail: { cases: [TAGS_CASE], datasetVersion: "0123456789ab" } }),
    );
    const score = run.detail?.modes[0]?.scores[0];

    // budget 2: the third call is recorded, not run, and the model never gets to answer
    expect([score?.calls, tools.ran.length, score?.failure]).toEqual([3, 2, "no final answer text"]);
  });

  it("reads nothing live and plays no tool-selection mode when it is given only detail cases", async () => {
    const run = await runToolEval(
      { model: new StubModel(PLANS), tools: new StubTools(), accuracy: NO_LIVE_READS },
      request(),
    );

    expect(run.modes).toEqual([]);
  });

  it("adds the detail tokens to the run's usage and prices them", async () => {
    // 2 cases, 2 turns each: 4 turns of 1000 input, 100 output and 2000 cache-read tokens
    const run = await runToolEval({ model: new StubModel(PLANS), tools: new StubTools() }, request());

    expect([run.detail?.modes[0]?.usage.inputTokens, run.usage.inputTokens, run.costUsd]).toEqual([
      4000, 4000, 0.00068,
    ]);
  });

  it("leaves the Book-set totals and the tool-selection scores as they are without detail cases", async () => {
    const plans = {
      ...PLANS,
      [SERIES.request]: { turns: [[call("calibre_find_books", { query: "series:Sherlock" })]] },
    };
    const accuracy: AccuracyPorts = {
      async reference() {
        return { ok: true, books: [3, 10] };
      },
      async answer() {
        return { ok: true, books: [3, 10] };
      },
    };
    const base = request({
      cases: [FIND],
      accuracy: { cases: [SERIES], datasetVersion: "fedcba987654" },
      detail: undefined,
    });
    const without = await runToolEval({ model: new StubModel(plans), tools: new StubTools(), accuracy }, base);
    const withDetail = await runToolEval(
      { model: new StubModel(plans), tools: new StubTools(), accuracy },
      { ...base, detail: { cases: [RATINGS, TAGS_CASE], datasetVersion: "0123456789ab" } },
    );

    expect([withDetail.modes, withDetail.accuracy, withDetail.caseCount, withDetail.datasetVersion]).toEqual([
      without.modes,
      without.accuracy,
      without.caseCount,
      without.datasetVersion,
    ]);
  });
});

describe("renderReport: the detail section", () => {
  it("gives each case's scores with the characters per tool, the sums, the failures and the cost row", async () => {
    const run = await runToolEval({ model: new StubModel(PLANS), tools: new StubTools() }, request());

    expect(renderReport(run)).toBe(
      [
        "# Tool-selection eval: claude-haiku-5-5, dataset abc123def456, 0 cases",
        "",
        "## Query accuracy, detail: deferred behind tool search",
        "",
        "Dataset 0123456789ab, 2 cases. Outside the tool-selection pass rate and the Book-set totals. Success: the final answer text holds every expected fact.",
        "",
        "| case | success | tool calls | characters | characters per tool |",
        "| --- | --- | --- | --- | --- |",
        "| en-detail-ratings | yes | 3 | 71 | calibre_get_book 46, calibre_find_books 25 |",
        "| uk-detail-tags | no | 1 | 25 | calibre_find_books 25 |",
        "| total | 1/2 | 4 | 96 | calibre_find_books 50, calibre_get_book 46 |",
        "",
        "Failures:",
        "",
        '- uk-detail-tags: missing "Statistics"',
        "",
        "## Cost",
        "",
        "| mode | input tokens | output tokens | cache read | cache write | USD |",
        "| --- | --- | --- | --- | --- | --- |",
        "| query accuracy detail, deferred behind tool search | 4000 | 400 | 8000 | 0 | $0.0007 |",
        "| total | 4000 | 400 | 8000 | 0 | $0.0007 |",
        "",
      ].join("\n"),
    );
  });

  it("shows a dash for a case with no tool result, and says No failures. when every case succeeds", async () => {
    const plans = { [RATINGS.request]: { turns: [], answer: "Memoirs 5" } };
    const run = await runToolEval(
      { model: new StubModel(plans), tools: new StubTools() },
      request({ detail: { cases: [RATINGS], datasetVersion: "0123456789ab" } }),
    );

    expect(renderReport(run)).toContain(
      "| en-detail-ratings | yes | 0 | 0 | — |\n| total | 1/1 | 0 | 0 | — |\n\nNo failures.\n",
    );
  });

  it("puts the detail sections after the query-accuracy sections and before the cost", async () => {
    const plans = {
      ...PLANS,
      [SERIES.request]: { turns: [[call("calibre_find_books", { query: "series:Sherlock" })]] },
    };
    const accuracy: AccuracyPorts = {
      async reference() {
        return { ok: true, books: [3, 10] };
      },
      async answer() {
        return { ok: true, books: [3, 10] };
      },
    };
    const run = await runToolEval(
      { model: new StubModel(plans), tools: new StubTools(), accuracy },
      request({ accuracy: { cases: [SERIES], datasetVersion: "fedcba987654" } }),
    );
    const headings = renderReport(run)
      .split("\n")
      .filter((line) => line.startsWith("## "));

    expect(headings).toEqual([
      "## Query accuracy: deferred behind tool search",
      "## Query accuracy, detail: deferred behind tool search",
      "## Cost",
    ]);
  });
});
