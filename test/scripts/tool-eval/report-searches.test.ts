// The tool searches a model made in deferred mode (#326): the report shows each one, with its query and
// the tools that came back, in order with the client calls, and never scores one. Driven through the
// runner on a model with fixed turns.
import { describe, expect, it } from "vitest";
import type { CatalogTool, EvalCase } from "../../../scripts/lib/tool-eval/case.mjs";
import { renderReport } from "../../../scripts/lib/tool-eval/report.mjs";
import { runToolEval, ZERO_USAGE, type Mode, type ModelTurn } from "../../../scripts/lib/tool-eval/run.mjs";

const tool = (name: string): CatalogTool => ({
  name,
  inputSchema: { type: "object" },
  annotations: { readOnlyHint: true },
});
const CATALOG = ["calibre_get_book_outline", "calibre_read_book"].map(tool);

/** "Read chapter 3": outline, then read, in at most 3 calls. */
const CHAPTER: EvalCase = {
  id: "en-chapter",
  request: "read chapter 3",
  tags: { intent: "read", difficulty: "medium", language: "en", source: "synthetic" },
  expect: { chain: [{ tool: "calibre_get_book_outline" }, { tool: "calibre_read_book" }] },
  split: "dev",
  file: "eval/tool-selection/cases/x.json",
};

type Turn = Omit<ModelTurn, "usage">;
const calls = (...tools: string[]) =>
  tools.map((name, index) => ({ id: `${name}-${index}`, tool: name, arguments: {} }));

/** Plays the case on a model with these turns, in one mode. */
async function play(turns: Turn[], mode: Mode = "deferred") {
  let turn = 0;
  const next = async (): Promise<ModelTurn> => {
    const now = turns[turn] ?? { calls: [] };
    turn += 1;
    return { ...now, usage: ZERO_USAGE };
  };
  return runToolEval(
    {
      model: { id: "claude-haiku-5-5", start: () => ({ next }) },
      tools: { call: async () => ({ text: "", isError: false }) },
    },
    { cases: [CHAPTER], catalog: CATALOG, modes: [mode], datasetVersion: "abc123def456" },
  );
}

const READ_AFTER_SEARCH: Turn[] = [
  { calls: calls("calibre_read_book"), searches: [] },
  {
    calls: calls("calibre_read_book"),
    searches: [{ query: "table of contents", tools: ["calibre_find_books", "calibre_read_book"], callsBefore: 0 }],
  },
];

const OUTLINE_AFTER_SEARCH: Turn[] = [
  {
    calls: calls("calibre_get_book_outline"),
    searches: [{ query: "chapters", tools: ["calibre_get_book_outline"], callsBefore: 0 }],
  },
  { calls: calls("calibre_read_book") },
];

describe("renderReport: tool searches in deferred mode", () => {
  it("shows a failing case's searches in order with its calls, on the failure line", async () => {
    expect(renderReport(await play(READ_AFTER_SEARCH))).toContain(
      "- en-chapter (dev): expected calibre_get_book_outline → calibre_read_book, called calibre_read_book → calibre_read_book; " +
        'steps: calibre_read_book → search "table of contents" (found calibre_find_books, calibre_read_book) → calibre_read_book; ' +
        "arguments: calibre_read_book {} → calibre_read_book {}\n",
    );
  });

  it("says on the failure line when the model never searched", async () => {
    expect(renderReport(await play([{ calls: calls("calibre_read_book") }]))).toContain(
      "called calibre_read_book; no tool search; arguments: calibre_read_book {}\n",
    );
  });

  it("says nothing about searches with all tools loaded", async () => {
    expect(renderReport(await play([{ calls: calls("calibre_read_book") }], "all"))).toContain(
      "called calibre_read_book; arguments: calibre_read_book {}\n",
    );
  });

  it("lists a passed case's searches too", async () => {
    expect(renderReport(await play(OUTLINE_AFTER_SEARCH))).toContain(
      "No failures.\n\nTool searches in passed cases:\n\n" +
        '- en-chapter (dev): search "chapters" (found calibre_get_book_outline) → calibre_get_book_outline → calibre_read_book\n',
    );
    expect(renderReport(await play(OUTLINE_AFTER_SEARCH))).toContain("calibre_read_book\n\n## Cost");
  });

  it("puts a late result on the search that asked for it, where the search was made", async () => {
    const late: Turn[] = [
      {
        calls: calls("calibre_read_book"),
        searches: [
          { query: "chapters", tools: [], callsBefore: 0, pending: "s1" },
          { query: "toc", tools: [], callsBefore: 0, pending: "s2" },
        ],
      },
      { calls: [], lateResults: [{ id: "s2", tools: ["calibre_get_book_outline"] }] },
    ];

    expect(renderReport(await play(late))).toContain(
      'steps: search "chapters" (no result) → search "toc" (found calibre_get_book_outline) → calibre_read_book; arguments: calibre_read_book {}\n',
    );
  });

  it("shows a search after the last call, one that found nothing, and one that failed", async () => {
    const searches = [
      { query: "outline", tools: [], callsBefore: 1 },
      { query: "toc", tools: [], error: "unavailable", callsBefore: 1 },
    ];

    expect(renderReport(await play([{ calls: calls("calibre_read_book"), searches }]))).toContain(
      'steps: calibre_read_book → search "outline" (found nothing) → search "toc" (failed: unavailable); arguments: calibre_read_book {}\n',
    );
  });
});

describe("renderReport: the model's text when it makes no call (#655)", () => {
  const ASKED = "Which folder exactly? I need the absolute path, as your computer shows it.";

  it("shows the final text on the failure line with all tools loaded", async () => {
    expect(renderReport(await play([{ calls: [], text: ASKED }], "all"))).toContain(
      `called no tool; model said: "${ASKED}"\n`,
    );
  });

  it("shows it after the steps in deferred mode", async () => {
    const searches = [{ query: "folder", tools: ["calibre_read_book"], callsBefore: 0 }];

    expect(renderReport(await play([{ calls: [], searches, text: ASKED }]))).toContain(
      `steps: search "folder" (found calibre_read_book); model said: "${ASKED}"\n`,
    );
  });

  it("trims a long text to one line", async () => {
    const long = `first line\n\nsecond   line ${"x".repeat(400)}`;

    const report = renderReport(await play([{ calls: [], text: long }], "all"));

    expect(report).toMatch(/model said: "first line second line x+…"\n/);
    expect(report.split("\n").find((line) => line.includes("model said"))?.length).toBeLessThan(400);
  });

  it("keeps a text of exactly 200 characters whole and trims its edges", async () => {
    const exact = "y".repeat(200);

    expect(renderReport(await play([{ calls: [], text: `\n  ${exact} \n` }], "all"))).toContain(
      `model said: "${exact}"\n`,
    );
  });

  it("says nothing for a case that stopped on its call budget with text in the same turn", async () => {
    const turn = { calls: calls(...Array.from({ length: 4 }, () => "calibre_read_book")), text: ASKED };

    expect(renderReport(await play([turn], "all"))).not.toContain("model said");
  });

  it("says nothing for a text of only white space", async () => {
    expect(renderReport(await play([{ calls: [], text: " \n " }], "all"))).not.toContain("model said");
  });

  it("says nothing when the case made a call or the model wrote no text", async () => {
    expect(renderReport(await play([{ calls: calls("calibre_read_book"), text: ASKED }], "all"))).not.toContain(
      "model said",
    );
    expect(renderReport(await play([{ calls: [] }], "all"))).not.toContain("model said");
  });
});

describe("runToolEval: a tool search is not a call", () => {
  it("scores the case the same with and without its searches", async () => {
    const without = OUTLINE_AFTER_SEARCH.map((turn) => ({ calls: turn.calls }));
    const many = OUTLINE_AFTER_SEARCH.map((turn) => ({
      ...turn,
      searches: Array.from({ length: 5 }, () => ({ query: "q", tools: [], callsBefore: 0 })),
    }));

    const [plain, searched] = [await play(without), await play(many)];
    expect(searched.modes[0]?.summary).toEqual(plain.modes[0]?.summary);
    expect(searched.modes[0]?.scores[0]).toMatchObject({ pass: true, calls: plain.modes[0]?.scores[0]?.calls });
  });
});

const withArguments = (args: { [name: string]: string | number[] }): Turn[] => [
  { calls: [{ id: "1", tool: "calibre_read_book", arguments: args }] },
];

describe("renderReport: the arguments of a failed case (#895)", () => {
  it("shows each call's arguments on the failure line", async () => {
    expect(renderReport(await play(withArguments({ query: "tags:Detective", book_ids: [3, 10] }), "all"))).toContain(
      'called calibre_read_book; arguments: calibre_read_book {"query":"tags:Detective","book_ids":[3,10]}\n',
    );
  });

  it("cuts a long value and keeps the ones after it", async () => {
    const report = renderReport(await play(withArguments({ query: "x".repeat(200), book_ids: [3] }), "all"));

    expect(report).toContain(`{"query":"${"x".repeat(99)}…,"book_ids":[3]}\n`);
  });
});
