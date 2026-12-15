// The query-accuracy cases end to end on a stub model (#469): the runner plays them in the same modes
// as the tool-selection cases, reads the expected Book set and the agent's answer through the live
// ports (stubbed here), and reports the three scores in their own section, outside the tool-selection
// pass rate. `--server-ref` starts the server from a checkout of another commit (a stub checkout here).
import { describe, expect, it } from "vitest";
import type { AccuracyCase } from "../../../scripts/lib/tool-eval/accuracy-case.mjs";
import type { BookSet } from "../../../scripts/lib/tool-eval/accuracy-score.mjs";
import type { CatalogTool, EvalCase, JsonObject } from "../../../scripts/lib/tool-eval/case.mjs";
import { renderReport } from "../../../scripts/lib/tool-eval/report.mjs";
import {
  runToolEval,
  type AccuracyPorts,
  type Mode,
  type ModelCall,
  type ModelSession,
  type SelectionModel,
  type ToolEvalRequest,
  type ToolOutcome,
  type ToolRunner,
  type Usage,
} from "../../../scripts/lib/tool-eval/run.mjs";
import type { RecordedCall } from "../../../scripts/lib/tool-eval/score.mjs";
import { withServerRoot, type Checkout } from "../../../scripts/lib/tool-eval/server-root.mjs";

const read = (name: string): CatalogTool => ({
  name,
  description: `${name} reads.`,
  inputSchema: { type: "object", properties: { query: { type: "string" } } },
  annotations: { readOnlyHint: true },
});

const CATALOG: CatalogTool[] = [
  read("calibre_find_books"),
  read("calibre_search_full_text"),
  { ...read("calibre_remove_books"), annotations: { readOnlyHint: false } },
];

const TAGS = { intent: "series", difficulty: "easy", language: "en", source: "synthetic" } as const;

const SERIES: AccuracyCase = {
  id: "en-qa-series",
  request: "Every Sherlock Holmes book",
  tags: TAGS,
  expect: { kind: "reference", reference: 'series:"=Sherlock Holmes"', budget: 3 },
  file: "eval/tool-selection/query-accuracy/find.json",
};
const STATS: AccuracyCase = {
  id: "ru-qa-stats",
  request: "Что у меня есть по статистике?",
  tags: { ...TAGS, language: "ru" },
  expect: { kind: "books", books: [13], budget: 2 },
  file: "eval/tool-selection/query-accuracy/find.json",
};
const MORLOCKS: AccuracyCase = {
  id: "en-qa-morlocks",
  request: "In which book do the Morlocks appear?",
  tags: TAGS,
  expect: { kind: "passages", books: [9], budget: 2 },
  file: "eval/tool-selection/query-accuracy/text.json",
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

/** A model that answers each request with fixed turns of calls; past the last turn it calls nothing. */
class StubModel implements SelectionModel {
  readonly started: { request: string; mode: Mode }[] = [];

  constructor(
    private readonly turns: Record<string, ModelCall[][]>,
    readonly id = "claude-haiku-5-5",
  ) {}

  start(conversation: { request: string; mode: Mode }): ModelSession {
    this.started.push({ request: conversation.request, mode: conversation.mode });
    const turns = this.turns[conversation.request] ?? [];
    let turn = 0;
    return {
      next: async () => {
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

/** Live ports with fixed Book sets: references by expression, answers by the call's query. */
class StubAccuracy implements AccuracyPorts {
  readonly references: string[] = [];
  readonly answers: RecordedCall[] = [];

  constructor(private readonly sets: { references: Record<string, number[]>; answers: Record<string, number[]> }) {}

  async reference(expression: string): Promise<BookSet> {
    this.references.push(expression);
    return { ok: true, books: this.sets.references[expression] ?? [] };
  }

  async answer(recorded: RecordedCall): Promise<BookSet> {
    this.answers.push(recorded);
    return { ok: true, books: this.sets.answers[String(recorded.arguments["query"])] ?? [] };
  }
}

const LIVE = {
  references: { 'series:"=Sherlock Holmes"': [3, 10] },
  answers: { "series:Sherlock": [3, 10], statistics: [12, 13], Morlocks: [9] },
};

function request(cases: AccuracyCase[], over: Partial<ToolEvalRequest> = {}): ToolEvalRequest {
  return {
    cases: [],
    catalog: CATALOG,
    modes: ["deferred"],
    datasetVersion: "abc123def456",
    accuracy: { cases, datasetVersion: "fedcba987654" },
    ...over,
  };
}

describe("runToolEval: query-accuracy cases", () => {
  it("reads the reference live and re-runs the agent's last calibre_find_books call", async () => {
    const model = new StubModel({
      [SERIES.request]: [
        [call("calibre_find_books", { query: "Holmes" })],
        [call("calibre_find_books", { query: "series:Sherlock" })],
      ],
    });
    const accuracy = new StubAccuracy(LIVE);
    const run = await runToolEval({ model, tools: new StubTools(), accuracy }, request([SERIES]));

    expect([accuracy.references, accuracy.answers, run.accuracy?.modes[0]?.scores[0]?.success]).toEqual([
      ['series:"=Sherlock Holmes"'],
      [{ tool: "calibre_find_books", arguments: { query: "series:Sherlock" } }],
      true,
    ]);
  });

  it("scores the three numbers: success, every call, the characters of every result the model saw", async () => {
    const model = new StubModel({
      [SERIES.request]: [
        [
          call("calibre_search_full_text", { query: "Holmes" }),
          call("calibre_find_books", { query: "series:Sherlock" }),
        ],
      ],
    });
    const run = await runToolEval(
      { model, tools: new StubTools(), accuracy: new StubAccuracy(LIVE) },
      request([SERIES]),
    );
    const score = run.accuracy?.modes[0]?.scores[0];

    // "calibre_search_full_text result" is 31 characters, "calibre_find_books result" 25
    expect([score?.success, score?.calls, score?.characters]).toEqual([true, 2, 56]);
  });

  it("uses a fixed-Books case's ids and reads no reference for it", async () => {
    const model = new StubModel({ [STATS.request]: [[call("calibre_find_books", { query: "statistics" })]] });
    const accuracy = new StubAccuracy(LIVE);
    const run = await runToolEval({ model, tools: new StubTools(), accuracy }, request([STATS]));

    expect([accuracy.references, run.accuracy?.modes[0]?.scores[0]?.failure]).toEqual([[], "answer 12, 13: extra 12"]);
  });

  it("re-runs the last full-text search of a passage task", async () => {
    const model = new StubModel({
      [MORLOCKS.request]: [
        [call("calibre_find_books", { query: "Wells" })],
        [call("calibre_search_full_text", { query: "Morlocks" })],
      ],
    });
    const accuracy = new StubAccuracy(LIVE);
    const run = await runToolEval({ model, tools: new StubTools(), accuracy }, request([MORLOCKS]));

    expect([accuracy.answers.map((c) => c.tool), run.accuracy?.modes[0]?.scores[0]?.success]).toEqual([
      ["calibre_search_full_text"],
      true,
    ]);
  });

  it("stops a model one call past the case's budget", async () => {
    const forever = Array.from({ length: 20 }, () => [call("calibre_find_books", { query: "statistics" })]);
    const tools = new StubTools();
    const run = await runToolEval(
      { model: new StubModel({ [STATS.request]: forever }), tools, accuracy: new StubAccuracy(LIVE) },
      request([STATS]),
    );

    expect([run.accuracy?.modes[0]?.scores[0]?.calls, tools.ran.length]).toEqual([3, 2]);
  });

  it("takes the answer from the last call that ran, not the one past the budget", async () => {
    const turns = [
      [call("calibre_find_books", { query: "a" })],
      [call("calibre_find_books", { query: "statistics" })],
      [call("calibre_find_books", { query: "past the budget" })],
    ];
    const accuracy = new StubAccuracy(LIVE);
    await runToolEval(
      { model: new StubModel({ [STATS.request]: turns }), tools: new StubTools(), accuracy },
      request([STATS]),
    );

    expect(accuracy.answers.map((c) => c.arguments["query"])).toEqual(["statistics"]);
  });

  it("plays the cases in every mode asked for, and keeps them out of the tool-selection pass rate", async () => {
    const model = new StubModel({
      [FIND.request]: [[call("calibre_find_books", { query: "Tolkien" })]],
      [SERIES.request]: [[call("calibre_find_books", { query: "series:Sherlock" })]],
    });
    const run = await runToolEval(
      { model, tools: new StubTools(), accuracy: new StubAccuracy(LIVE) },
      request([SERIES], { cases: [FIND], modes: ["all", "deferred"] }),
    );

    expect([
      run.modes.map((m) => [m.mode, m.summary.overall]),
      run.accuracy?.modes.map((m) => [m.mode, m.totals]),
      run.caseCount,
    ]).toEqual([
      [
        ["all", { passed: 1, total: 1 }],
        ["deferred", { passed: 1, total: 1 }],
      ],
      [
        ["all", { succeeded: 1, total: 1, calls: 1, characters: 25 }],
        ["deferred", { succeeded: 1, total: 1, calls: 1, characters: 25 }],
      ],
      1,
    ]);
  });

  it("runs no tool-selection mode when it is given only query-accuracy cases", async () => {
    const run = await runToolEval(
      { model: new StubModel({}), tools: new StubTools(), accuracy: new StubAccuracy(LIVE) },
      request([SERIES]),
    );

    expect(run.modes).toEqual([]);
  });

  it("adds the query-accuracy tokens to the run's usage", async () => {
    // one case, one turn with no call: 1000 input tokens
    const run = await runToolEval(
      { model: new StubModel({}), tools: new StubTools(), accuracy: new StubAccuracy(LIVE) },
      request([SERIES]),
    );

    expect([run.accuracy?.modes[0]?.usage.inputTokens, run.usage.inputTokens]).toEqual([1000, 1000]);
  });

  it("refuses query-accuracy cases with no live ports to read them", async () => {
    await expect(runToolEval({ model: new StubModel({}), tools: new StubTools() }, request([SERIES]))).rejects.toThrow(
      "query-accuracy cases need the accuracy ports",
    );
  });
});

describe("renderReport: the query-accuracy section", () => {
  it("gives each case's three scores, the run's sums, the failures and the cost row", async () => {
    const model = new StubModel({
      [SERIES.request]: [[call("calibre_find_books", { query: "series:Sherlock" })]],
      [STATS.request]: [[call("calibre_find_books", { query: "statistics" })]],
    });
    const run = await runToolEval(
      { model, tools: new StubTools(), accuracy: new StubAccuracy(LIVE) },
      request([SERIES, STATS]),
    );

    expect(renderReport(run)).toBe(
      [
        "# Tool-selection eval: claude-haiku-5-5, dataset abc123def456, 0 cases",
        "",
        "## Query accuracy: deferred behind tool search",
        "",
        "Dataset fedcba987654, 2 cases. Runs compare by success, then tool calls, then characters.",
        "",
        "| case | success | tool calls | characters |",
        "| --- | --- | --- | --- |",
        "| en-qa-series | yes | 1 | 25 |",
        "| ru-qa-stats | no | 1 | 25 |",
        "| total | 1/2 | 2 | 50 |",
        "",
        "Failures:",
        "",
        "- ru-qa-stats: answer 12, 13: extra 12",
        "",
        "## Cost",
        "",
        "| mode | input tokens | output tokens | cache read | cache write | USD |",
        "| --- | --- | --- | --- | --- | --- |",
        "| query accuracy, deferred behind tool search | 4000 | 400 | 8000 | 0 | $0.0007 |",
        "| total | 4000 | 400 | 8000 | 0 | $0.0007 |",
        "",
      ].join("\n"),
    );
  });

  it("says No failures. when every case succeeds", async () => {
    const model = new StubModel({ [SERIES.request]: [[call("calibre_find_books", { query: "series:Sherlock" })]] });
    const run = await runToolEval(
      { model, tools: new StubTools(), accuracy: new StubAccuracy(LIVE) },
      request([SERIES]),
    );

    expect(renderReport(run)).toContain("| total | 1/1 | 1 | 25 |\n\nNo failures.\n");
  });
});

/** A checkout that records what it was asked for and whether it was removed. */
function stubCheckout() {
  const log: string[] = [];
  const checkout = (repoRoot: string, ref: string): Checkout => {
    log.push(`checkout ${ref} of ${repoRoot}`);
    return { root: `/tmp/server-${ref}`, remove: () => log.push(`remove /tmp/server-${ref}`) };
  };
  return { log, checkout };
}

describe("withServerRoot (--server-ref)", () => {
  it("starts the server from a checkout of the given commit, and removes it afterwards", async () => {
    const { log, checkout } = stubCheckout();
    const root = await withServerRoot({ repoRoot: "/repo", serverRef: "acbaa6c", checkout }, async (at) => {
      log.push(`server from ${at}`);
      return at;
    });

    expect([root, log]).toEqual([
      "/tmp/server-acbaa6c",
      ["checkout acbaa6c of /repo", "server from /tmp/server-acbaa6c", "remove /tmp/server-acbaa6c"],
    ]);
  });

  it("removes the checkout when the run fails", async () => {
    const { log, checkout } = stubCheckout();
    const failing = withServerRoot({ repoRoot: "/repo", serverRef: "acbaa6c", checkout }, async () => {
      throw new Error("API down");
    });

    await expect(failing).rejects.toThrow("API down");
    expect(log).toEqual(["checkout acbaa6c of /repo", "remove /tmp/server-acbaa6c"]);
  });

  it("starts the server from this checkout when no commit is given", async () => {
    const { log, checkout } = stubCheckout();
    const root = await withServerRoot({ repoRoot: "/repo", checkout }, async (at) => at);

    expect([root, log]).toEqual(["/repo", []]);
  });
});
