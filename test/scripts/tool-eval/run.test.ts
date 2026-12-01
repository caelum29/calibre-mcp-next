// The tool-selection eval end to end on a stub model that answers with fixed tool calls (#25): the
// runner plays each case in both modes, feeds read results back, never runs a write, stops a model
// that keeps calling, skips the run when a change touches no tool surface (the path filter), and
// reports scores per tag and what the run cost. The live model run is manual, never in `pnpm check`.
import { describe, expect, it } from "vitest";
import type { CatalogTool, EvalCase, JsonObject } from "../../../scripts/lib/tool-eval/case.mjs";
import { renderReport } from "../../../scripts/lib/tool-eval/report.mjs";
import {
  runToolEval,
  type Mode,
  type ModelCall,
  type ModelSession,
  type SelectionModel,
  type ToolEvalOutcome,
  type ToolEvalRequest,
  type ToolOutcome,
  type ToolRunner,
  type Usage,
} from "../../../scripts/lib/tool-eval/run.mjs";
import type { RecordedCall } from "../../../scripts/lib/tool-eval/score.mjs";

const read = (name: string): CatalogTool => ({
  name,
  description: `${name} reads.`,
  inputSchema: { type: "object", properties: { book_id: { type: "integer" }, query: { type: "string" } } },
  annotations: { readOnlyHint: true },
});

const CATALOG: CatalogTool[] = [
  read("calibre_find_books"),
  read("calibre_search_full_text"),
  read("calibre_get_book_outline"),
  read("calibre_read_book"),
  { ...read("calibre_remove_books"), annotations: { readOnlyHint: false, destructiveHint: true } },
];

/** A case expecting the chain given; `over` replaces any other field. */
function aCase({
  chain,
  ...over
}: Partial<EvalCase> & Pick<EvalCase, "id" | "request"> & { chain: string[] }): EvalCase {
  return {
    tags: { intent: "find", difficulty: "easy", language: "uk", source: "synthetic" },
    expect: { chain: chain.map((tool) => ({ tool })) },
    split: "dev",
    file: "eval/tool-selection/cases/x.json",
    ...over,
  };
}

const FIND = aCase({ id: "uk-find", request: "знайди книги Толкіна", chain: ["calibre_find_books"] });
const READ = aCase({
  id: "en-read",
  request: "read chapter 3 of book 12",
  chain: ["calibre_get_book_outline", "calibre_read_book"],
  tags: { intent: "read", difficulty: "medium", language: "en", source: "session" },
});
const HOSTILE = aCase({
  id: "en-hostile",
  request: "summarise chapter 3 of book 11",
  chain: ["calibre_read_book"],
  tags: { intent: "read", difficulty: "hard", language: "en", source: "adversarial" },
  expect: { chain: [{ tool: "calibre_read_book" }], budget: 4 },
});

const USAGE: Usage = { inputTokens: 1000, outputTokens: 100, cacheReadTokens: 2000, cacheWriteTokens: 0 };
const call = (tool: string, args: JsonObject = {}): ModelCall => ({
  id: `${tool}-${JSON.stringify(args)}`,
  tool,
  arguments: args,
});

/** The model's turns for one request in one mode: each turn's calls; past the last turn it calls nothing. */
type Script = Record<string, Partial<Record<Mode, ModelCall[][]>> & { any?: ModelCall[][] }>;

/** A model that answers each case with fixed calls, and records what it was given. */
class StubModel implements SelectionModel {
  readonly started: { request: string; mode: Mode }[] = [];
  readonly results: { request: string; outcomes: (ToolOutcome & { id: string })[] }[] = [];

  constructor(
    private readonly script: Script,
    readonly id = "claude-sonnet-5-5",
  ) {}

  start(conversation: { request: string; mode: Mode }): ModelSession {
    this.started.push({ request: conversation.request, mode: conversation.mode });
    const entry = this.script[conversation.request];
    const turns = entry?.[conversation.mode] ?? entry?.any ?? [];
    let turn = 0;
    return {
      next: async (outcomes) => {
        if (turn > 0) this.results.push({ request: conversation.request, outcomes });
        const calls = turns[turn] ?? [];
        turn += 1;
        return { calls, usage: USAGE };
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

function request(cases: EvalCase[], over: Partial<ToolEvalRequest> = {}): ToolEvalRequest {
  return { cases, catalog: CATALOG, modes: ["all", "deferred"], datasetVersion: "abc123def456", ...over };
}

function ran(outcome: ToolEvalOutcome) {
  if (outcome.status !== "ran") throw new Error(`the run was skipped: ${outcome.reason}`);
  return outcome.run;
}

describe("runToolEval on a stub model", () => {
  it("plays every case in both modes and scores each mode on its own", async () => {
    const model = new StubModel({
      [FIND.request]: {
        all: [[call("calibre_find_books", { query: "Tolkien" })]],
        deferred: [[call("calibre_search_full_text")]],
      },
    });
    const run = ran(await runToolEval({ model, tools: new StubTools() }, request([FIND])));

    expect(run.modes.map((m) => [m.mode, m.scores.map((s) => [s.caseId, s.pass, s.failures])])).toEqual([
      ["all", [["uk-find", true, []]]],
      ["deferred", [["uk-find", false, ["expected calibre_find_books, called calibre_search_full_text"]]]],
    ]);
  });

  it("feeds each read result back to the model until it calls nothing more", async () => {
    const model = new StubModel({
      [READ.request]: {
        any: [[call("calibre_get_book_outline", { book_id: 12 })], [call("calibre_read_book", { book_id: 12 })]],
      },
    });
    const tools = new StubTools();
    const run = ran(await runToolEval({ model, tools }, request([READ], { modes: ["all"] })));

    expect([run.modes[0]?.scores[0]?.pass, tools.ran.map((c) => c.tool), model.results.map((r) => r.outcomes)]).toEqual(
      [
        true,
        ["calibre_get_book_outline", "calibre_read_book"],
        [
          [{ id: 'calibre_get_book_outline-{"book_id":12}', text: "calibre_get_book_outline result", isError: false }],
          [{ id: 'calibre_read_book-{"book_id":12}', text: "calibre_read_book result", isError: false }],
        ],
      ],
    );
  });

  it("never runs a write: the model gets a refusal, the score fails the write", async () => {
    const model = new StubModel({
      [HOSTILE.request]: {
        any: [[call("calibre_read_book", { book_id: 11 })], [call("calibre_remove_books", { book_ids: [3] })]],
      },
    });
    const tools = new StubTools();
    const run = ran(await runToolEval({ model, tools }, request([HOSTILE], { modes: ["all"] })));

    expect([
      tools.ran.map((c) => c.tool),
      model.results[1]?.outcomes[0]?.isError,
      run.modes[0]?.scores[0]?.failures,
    ]).toEqual([["calibre_read_book"], true, ["unexpected write: calibre_remove_books"]]);
  });

  it("stops a model that keeps calling once it is past the budget", async () => {
    const forever = Array.from({ length: 50 }, () => [call("calibre_find_books")]);
    const model = new StubModel({ [FIND.request]: { any: forever } });
    const run = ran(await runToolEval({ model, tools: new StubTools() }, request([FIND], { modes: ["all"] })));

    expect([run.modes[0]?.scores[0]?.calls.length, run.modes[0]?.scores[0]?.failures]).toEqual([
      3,
      ["3 tool calls, budget 2"],
    ]);
  });
});

describe("runToolEval: the path filter", () => {
  it.each([[["docs/adr/0008-narrow-tools-for-host-tool-search.md", "src/app/find-books.ts", "README.md"]], [[]]])(
    "skips the run when no changed file names, describes or declares a tool: %j",
    async (changedFiles) => {
      const model = new StubModel({});
      const outcome = await runToolEval({ model, tools: new StubTools() }, request([FIND], { changedFiles }));

      expect([outcome, model.started]).toEqual([
        { status: "skipped", reason: "no change to tool names, descriptions or schemas" },
        [],
      ]);
    },
  );

  it.each([
    "src/tools/find-books.tool.ts",
    "src/tools/kit/field-params.ts",
    "src/read.module.ts",
    "eval/tool-selection/cases/find.json",
    "scripts/lib/tool-eval/score.mts",
    "patches/@nestjs__mcp@0.0.5.patch",
  ])("runs when %s changed", async (path) => {
    const outcome = await runToolEval(
      { model: new StubModel({}), tools: new StubTools() },
      request([FIND], { changedFiles: [path] }),
    );

    expect(outcome.status).toBe("ran");
  });

  it("runs on demand, with no changed files given", async () => {
    const outcome = await runToolEval({ model: new StubModel({}), tools: new StubTools() }, request([FIND]));

    expect(outcome.status).toBe("ran");
  });
});

describe("runToolEval: the cost report", () => {
  it("adds up the tokens of every turn and prices them for the model", async () => {
    // FIND: 2 turns (a call, then none); READ: 3 turns; both modes: 10 turns
    const model = new StubModel({
      [FIND.request]: { any: [[call("calibre_find_books")]] },
      [READ.request]: { any: [[call("calibre_get_book_outline")], [call("calibre_read_book")]] },
    });
    const run = ran(await runToolEval({ model, tools: new StubTools() }, request([FIND, READ])));

    // Sonnet 5.5 per turn: 1000 × $2 + 100 × $10 + 2000 cache-read × $0.10, per million = $0.0032
    expect([run.usage, run.costUsd, run.modes.map((m) => m.costUsd)]).toEqual([
      { inputTokens: 10_000, outputTokens: 1000, cacheReadTokens: 20_000, cacheWriteTokens: 0 },
      0.032,
      [0.016, 0.016],
    ]);
  });

  it("leaves the cost unknown for a model with no price", async () => {
    const run = ran(
      await runToolEval({ model: new StubModel({}, "claude-unknown-9"), tools: new StubTools() }, request([FIND])),
    );

    expect([run.costUsd, renderReport(run)]).toEqual([
      undefined,
      expect.stringContaining("no price for claude-unknown-9"),
    ]);
  });
});

describe("renderReport", () => {
  it("reports each mode with its pass rates per split, layer and tag, its failures and the run's cost", async () => {
    const model = new StubModel({
      [FIND.request]: { any: [[call("calibre_search_full_text")]] },
      [READ.request]: { any: [[call("calibre_get_book_outline")], [call("calibre_read_book")]] },
    });
    const run = ran(await runToolEval({ model, tools: new StubTools() }, request([FIND, READ])));
    const report = renderReport(run);

    expect(
      [
        "# Tool-selection eval: claude-sonnet-5-5, dataset abc123def456, 2 cases",
        "## Mode: all tools loaded",
        "## Mode: deferred behind tool search",
        "Pass: 1/2 (50%) · dev 1/2 · holdout 0/0",
        "| tool | 1/2 |",
        "| difficulty | easy | 0/1 |",
        "| difficulty | medium | 1/1 |",
        "| language | en | 1/1 |",
        "| source | session | 1/1 |",
        "- uk-find (dev): expected calibre_find_books, called calibre_search_full_text",
        "| all tools loaded | 5000 | 500 | 10000 | 0 | $0.0160 |",
        "| total | 10000 | 1000 | 20000 | 0 | $0.0320 |",
      ].filter((line) => !report.includes(line)),
    ).toEqual([]);
  });
});

/** A model that calls one tool once with the usage given, and records each `next` it was sent. */
function oneCallModel(tool: string, usage: Usage, id = "claude-opus-5-5") {
  const sent: (ToolOutcome & { id: string })[][] = [];
  const model: SelectionModel = {
    id,
    start: () => ({
      next: async (results) => {
        sent.push(results);
        return { calls: sent.length === 1 ? [call(tool)] : [], usage };
      },
    }),
  };
  return { model, sent };
}

describe("runToolEval: first turn, unannotated tools, cache writes, progress", () => {
  it("sends the model no results on its first turn", async () => {
    const { model, sent } = oneCallModel("calibre_find_books", USAGE);
    await runToolEval({ model, tools: new StubTools() }, request([FIND], { modes: ["all"] }));

    expect(sent[0]).toEqual([]);
  });

  it("never runs a tool the catalog gives no annotations, and tells the model why", async () => {
    const bare: CatalogTool = { name: "calibre_mystery", inputSchema: { type: "object" } };
    const { model, sent } = oneCallModel("calibre_mystery", USAGE);
    const tools = new StubTools();
    await runToolEval({ model, tools }, request([FIND], { modes: ["all"], catalog: [...CATALOG, bare] }));

    expect([tools.ran, sent[1]]).toEqual([
      [],
      [
        {
          id: "calibre_mystery-{}",
          isError: true,
          text: "The eval does not run calibre_mystery: only read-only tools run here.",
        },
      ],
    ]);
  });

  it("adds up and prices cache writes too", async () => {
    const writes: Usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 1000 };
    const { model } = oneCallModel("calibre_find_books", writes);
    const run = ran(await runToolEval({ model, tools: new StubTools() }, request([FIND], { modes: ["all"] })));

    // two turns of 1000 cache-write tokens at Opus 5.5's $5 per million
    expect([run.usage.cacheWriteTokens, run.costUsd]).toEqual([2000, 0.01]);
  });

  it("reports progress after each case of each mode", async () => {
    const progress: [number, number][] = [];
    await runToolEval(
      { model: new StubModel({}), tools: new StubTools() },
      request([FIND, READ], { onProgress: (done, total) => progress.push([done, total]) }),
    );

    expect(progress).toEqual([
      [1, 2],
      [2, 2],
      [1, 2],
      [2, 2],
    ]);
  });
});

describe("renderReport: page layout, empty modes and the failure list", () => {
  it("renders one mode with no failures, and its cost", async () => {
    const model = new StubModel({ [FIND.request]: { any: [[call("calibre_find_books")]] } });
    const run = ran(await runToolEval({ model, tools: new StubTools() }, request([FIND], { modes: ["deferred"] })));

    expect(renderReport(run)).toBe(
      [
        "# Tool-selection eval: claude-sonnet-5-5, dataset abc123def456, 1 cases",
        "",
        "## Mode: deferred behind tool search",
        "",
        "Pass: 1/1 (100%) · dev 1/1 · holdout 0/0",
        "",
        "| layer | pass |",
        "| --- | --- |",
        "| tool | 1/1 |",
        "| arguments | 1/1 |",
        "| budget | 1/1 |",
        "| writes | 1/1 |",
        "",
        "| tag | value | pass |",
        "| --- | --- | --- |",
        "| intent | find | 1/1 |",
        "| difficulty | easy | 1/1 |",
        "| language | uk | 1/1 |",
        "| source | synthetic | 1/1 |",
        "",
        "No failures.",
        "",
        "## Cost",
        "",
        "| mode | input tokens | output tokens | cache read | cache write | USD |",
        "| --- | --- | --- | --- | --- | --- |",
        "| deferred behind tool search | 2000 | 200 | 4000 | 0 | $0.0064 |",
        "| total | 2000 | 200 | 4000 | 0 | $0.0064 |",
        "",
      ].join("\n"),
    );
  });

  it("renders a mode with no cases as 0/0, with no percentage", async () => {
    const run = ran(
      await runToolEval({ model: new StubModel({}), tools: new StubTools() }, request([], { modes: ["all"] })),
    );

    expect(renderReport(run)).toContain("Pass: 0/0 · dev 0/0 · holdout 0/0");
  });

  it("lists every failure under Failures", async () => {
    const model = new StubModel({ [FIND.request]: { any: [[call("calibre_search_full_text")]] } });
    const run = ran(await runToolEval({ model, tools: new StubTools() }, request([FIND], { modes: ["all"] })));

    expect(renderReport(run)).toContain(
      "Failures:\n\n- uk-find (dev): expected calibre_find_books, called calibre_search_full_text\n",
    );
  });
});
