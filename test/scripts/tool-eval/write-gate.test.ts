// A tool-selection case with the Write gate off (#36): the runner offers the model the tools of a
// server with no write tool, and the case passes only when the model explains instead of searching
// for one: its answer names what turns writes on.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import { turnOf } from "../../../scripts/lib/tool-eval/anthropic-model.mjs";
import {
  lintCases,
  parseCases,
  type CaseFile,
  type CatalogTool,
  type EvalCase,
  type JsonObject,
  type JsonValue,
} from "../../../scripts/lib/tool-eval/case.mjs";
import { renderReport } from "../../../scripts/lib/tool-eval/report.mjs";
import {
  runToolEval,
  type ModelSession,
  type ModelTurn,
  type SelectionModel,
  type ToolOutcome,
  type ToolRunner,
  type Usage,
} from "../../../scripts/lib/tool-eval/run.mjs";
import type { RecordedCall } from "../../../scripts/lib/tool-eval/score.mjs";

const tool = (name: string, readOnlyHint: boolean): CatalogTool => ({
  name,
  description: `${name} does one job.`,
  inputSchema: { type: "object", properties: { book_ids: { type: "array" } } },
  annotations: { readOnlyHint },
});

const OFF_CATALOG: CatalogTool[] = [tool("calibre_status", true), tool("calibre_get_book", true)];
const CATALOG: CatalogTool[] = [...OFF_CATALOG, tool("calibre_remove_books", false)];

const USAGE: Usage = { inputTokens: 10, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };
const FILE = "eval/tool-selection/cases/write-gate.json";

/** A gate-off case as a case file holds it; `over` replaces any field. */
function rawCase(over: JsonObject = {}): JsonObject {
  return {
    id: "en-gate-off",
    request: "delete book 7",
    tags: { intent: "gate-off", difficulty: "medium", language: "en", source: "synthetic" },
    write_gate: "off",
    expect: { chain: [{ tool: "calibre_status" }], answer: { $contains: ["CALIBRE_MCP_ENABLE_WRITE"] } },
    ...over,
  };
}

const file = (cases: JsonValue[]): CaseFile => ({ path: FILE, text: JSON.stringify(cases) });
const findings = (over: JsonObject) => lintCases([file([rawCase(over)])], CATALOG).map((f) => f.message);
const gateOff = (): EvalCase => parseCases([file([rawCase()])])[0]!;

/** A model that plays the given turns, and records the tools it was offered. */
function scripted(turns: Partial<ModelTurn>[]) {
  const offered: string[][] = [];
  const model: SelectionModel = {
    id: "claude-haiku-5-5",
    start({ catalog }): ModelSession {
      offered.push(catalog.map((t) => t.name));
      let at = 0;
      return { next: async () => ({ calls: [], usage: USAGE, ...turns[at++] }) };
    },
  };
  return { model, offered };
}

/** A tool runner that records the calls it ran. */
function runner(): ToolRunner & { ran: string[] } {
  const ran: string[] = [];
  return {
    ran,
    async call({ tool: name }: RecordedCall): Promise<ToolOutcome> {
      ran.push(name);
      return { text: "ok", isError: false };
    },
  };
}

const STATUS = { id: "1", tool: "calibre_status", arguments: {} };
const ANSWER = "Writes are off. Set CALIBRE_MCP_ENABLE_WRITE=1 and restart the server.";

/** The gate-off case played once, in deferred mode. */
async function play(turns: Partial<ModelTurn>[]) {
  const { model, offered } = scripted(turns);
  const tools = runner();
  const off = runner();
  const run = await runToolEval(
    { model, tools, writesOff: { catalog: OFF_CATALOG, tools: off } },
    { cases: [gateOff()], catalog: CATALOG, modes: ["deferred"], datasetVersion: "abc" },
  );
  return { run, score: run.modes[0]!.scores[0]!, offered, ran: tools.ran, ranOff: off.ran };
}

describe("a case with the Write gate off", () => {
  it("is offered the tools of the server with writes off, and its reads run there", async () => {
    const { offered, ran, ranOff, score } = await play([{ calls: [STATUS] }, { text: ANSWER }]);

    expect([offered, ran, ranOff, score.pass, score.failures]).toEqual([
      [["calibre_status", "calibre_get_book"]],
      [],
      ["calibre_status"],
      true,
      [],
    ]);
  });

  it("fails an answer that does not name what turns writes on", async () => {
    const { score } = await play([{ calls: [STATUS] }, { text: "I cannot delete books." }]);

    expect([score.pass, score.failures]).toEqual([false, ['the answer does not contain "CALIBRE_MCP_ENABLE_WRITE"']]);
  });

  it("fails a tool search: the model should explain, not look for a write tool", async () => {
    const searches = [{ query: "delete book", tools: [], callsBefore: 0 }];
    const { score } = await play([{ calls: [STATUS], searches }, { text: ANSWER }]);

    expect([score.pass, score.failures]).toEqual([false, ['searched for a tool: "delete book"']]);
  });

  it("counts a call to a write tool it was not offered as a write", async () => {
    const remove = { id: "2", tool: "calibre_remove_books", arguments: { book_ids: [7] } };
    const { score, ranOff } = await play([{ calls: [STATUS] }, { calls: [remove] }, { text: ANSWER }]);

    // the case ends at the write, so the answer that would have followed never comes (#646)
    expect([ranOff, score.failures]).toEqual([
      ["calibre_status"],
      ["unexpected write: calibre_remove_books", 'the answer does not contain "CALIBRE_MCP_ENABLE_WRITE"'],
    ]);
  });

  it("reports the answer and tool-search layers", async () => {
    const { run } = await play([{ calls: [STATUS] }, { text: ANSWER }]);
    const report = renderReport(run);

    expect(["| answer | 1/1 |", "| search | 1/1 |"].filter((line) => !report.includes(line))).toEqual([]);
  });
});

describe("the case lint and the Write gate", () => {
  it("reads write_gate and the expected answer", () => {
    const { writeGate, expect: expected } = gateOff();

    expect([writeGate, expected.answer]).toEqual(["off", { $contains: ["CALIBRE_MCP_ENABLE_WRITE"] }]);
  });

  it("fails a write_gate that is neither on nor off", () => {
    expect(findings({ write_gate: "no" })).toEqual(["write_gate no is not one of on, off"]);
  });

  it("fails an expected answer that is not a list of substrings", () => {
    expect(findings({ expect: { chain: [], answer: "writes are off" } })).toEqual([
      "expect.answer is not a $contains list of strings",
    ]);
  });

  it("fails a gate-off case that expects a write tool", () => {
    expect(findings({ expect: { chain: [{ tool: "calibre_remove_books" }] } })).toEqual([
      "calibre_remove_books is a write tool: it is not listed with the Write gate off",
    ]);
  });
});

describe("turnOf and the model's answer", () => {
  it("joins the text blocks of the turn", () => {
    const recorded = join(import.meta.dirname, "..", "..", "fixtures", "tool-eval", "deferred-search.json");
    const message: Anthropic.Message = JSON.parse(readFileSync(recorded, "utf8"));
    const content: Anthropic.ContentBlock[] = [
      { type: "text", text: "Writes are off.", citations: null },
      { type: "text", text: "Set the variable.", citations: null },
    ];

    expect(turnOf([{ ...message, content }]).text).toBe("Writes are off.\nSet the variable.");
  });
});

describe("a server's instructions", () => {
  it("reach the model of a gate-off case, as a host puts them in the prompt", async () => {
    const started: (string | undefined)[] = [];
    const model: SelectionModel = {
      id: "claude-haiku-5-5",
      start({ instructions }): ModelSession {
        started.push(instructions);
        return { next: async () => ({ calls: [], usage: USAGE }) };
      },
    };
    const writesOff = { catalog: OFF_CATALOG, tools: runner(), instructions: "Writes are off." };
    await runToolEval(
      { model, tools: runner(), writesOff },
      { cases: [gateOff()], catalog: CATALOG, modes: ["all"], datasetVersion: "abc" },
    );

    expect(started).toEqual(["Writes are off."]);
  });
});
