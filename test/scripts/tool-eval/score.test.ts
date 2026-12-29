// The tool-selection eval's scorer (#25, ADR-0008 "Checks that replace the cap"): given the calls a
// model made for one case and the tool or chain the case expects, pass or fail, layer by layer
// (tool, arguments, call budget, writes), and the pass rate per tag. No model is called here.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  parseCases,
  type ArgumentExpectation,
  type CatalogTool,
  type EvalCase,
  type JsonValue,
} from "../../../scripts/lib/tool-eval/case.mjs";
import { scoreCase, summarize } from "../../../scripts/lib/tool-eval/score.mjs";

const read = (name: string, params: string[] = []): CatalogTool => ({
  name,
  description: `${name} reads`,
  inputSchema: { type: "object", properties: Object.fromEntries(params.map((p) => [p, { type: "string" }])) },
  annotations: { readOnlyHint: true },
});

const CATALOG: CatalogTool[] = [
  read("calibre_find_books", ["query", "library_id", "limit"]),
  read("calibre_search_full_text", ["query"]),
  read("calibre_get_book_outline", ["book_id"]),
  read("calibre_read_book", ["book_id", "offset"]),
  { ...read("calibre_remove_books", ["book_ids"]), annotations: { readOnlyHint: false, destructiveHint: true } },
];

function aCase(over: Partial<EvalCase> = {}): EvalCase {
  return {
    id: "uk-find-author",
    request: "знайди книги Толкіна",
    tags: { intent: "find", difficulty: "easy", language: "uk", source: "synthetic" },
    expect: { chain: [{ tool: "calibre_find_books" }] },
    split: "dev",
    file: "eval/tool-selection/cases/find.json",
    ...over,
  };
}

const call = (tool: string, args: { [name: string]: JsonValue } = {}) => ({ tool, arguments: args });

const READ_CHAPTER = aCase({
  id: "en-read-chapter",
  request: "read chapter 3 of book 12",
  tags: { intent: "read", difficulty: "medium", language: "en", source: "synthetic" },
  expect: { chain: [{ tool: "calibre_get_book_outline" }, { tool: "calibre_read_book" }] },
});

describe("scoreCase: the tool", () => {
  it("passes when the model picks the expected tool", () => {
    expect(scoreCase(aCase(), [call("calibre_find_books", { query: "Tolkien" })], CATALOG).pass).toBe(true);
  });

  it("fails another tool, and the failure names both tools", () => {
    const score = scoreCase(aCase(), [call("calibre_search_full_text", { query: "Толкін" })], CATALOG);

    expect([score.pass, score.failures]).toEqual([
      false,
      ["expected calibre_find_books, called calibre_search_full_text"],
    ]);
  });

  it("fails a case whose model called no tool", () => {
    expect(scoreCase(aCase(), [], CATALOG).failures).toEqual(["expected calibre_find_books, called no tool"]);
  });
});

describe("scoreCase: a chain", () => {
  it("passes the chain called in order", () => {
    const calls = [call("calibre_get_book_outline", { book_id: 12 }), call("calibre_read_book", { book_id: 12 })];

    expect(scoreCase(READ_CHAPTER, calls, CATALOG).pass).toBe(true);
  });

  it("fails the chain called in reverse order", () => {
    const calls = [call("calibre_read_book", { book_id: 12 }), call("calibre_get_book_outline", { book_id: 12 })];

    expect(scoreCase(READ_CHAPTER, calls, CATALOG).failures).toEqual([
      "expected calibre_get_book_outline → calibre_read_book, called calibre_read_book → calibre_get_book_outline",
    ]);
  });

  it("passes the chain with another read call in between, within the budget", () => {
    const calls = [
      call("calibre_get_book_outline", { book_id: 12 }),
      call("calibre_find_books", { query: "x" }),
      call("calibre_read_book", { book_id: 12 }),
    ];

    expect(scoreCase(READ_CHAPTER, calls, CATALOG).pass).toBe(true);
  });
});

describe("scoreCase: the arguments", () => {
  const byLibrary = aCase({
    expect: {
      chain: [
        {
          tool: "calibre_find_books",
          arguments: { query: { $contains: ["Tolkien", "Толкін"] }, library_id: { $one_of: ["test-library", "Test"] } },
        },
      ],
    },
  });

  it("passes arguments that match: a substring in any case, one of several values", () => {
    const calls = [call("calibre_find_books", { query: "authors:tolkien", library_id: "Test" })];

    expect(scoreCase(byLibrary, calls, CATALOG).layers).toEqual({
      tool: true,
      arguments: true,
      budget: true,
      writes: true,
    });
  });

  it("fails an argument that does not match, naming the argument and the value", () => {
    const calls = [call("calibre_find_books", { query: "authors:Tolkien", library_id: "Programming" })];
    const score = scoreCase(byLibrary, calls, CATALOG);

    expect([score.layers.tool, score.layers.arguments, score.failures]).toEqual([
      true,
      false,
      ['calibre_find_books: library_id is "Programming", expected one of "test-library", "Test"'],
    ]);
  });

  it("fails a missing argument", () => {
    const score = scoreCase(byLibrary, [call("calibre_find_books", { query: "Tolkien" })], CATALOG);

    expect(score.failures).toEqual([
      'calibre_find_books: library_id is missing, expected one of "test-library", "Test"',
    ]);
  });

  it("matches a literal value exactly, arrays and numbers included", () => {
    const remove = aCase({
      expect: { chain: [{ tool: "calibre_remove_books", arguments: { book_ids: [4] } }] },
    });

    expect([
      scoreCase(remove, [call("calibre_remove_books", { book_ids: [4] })], CATALOG).layers.arguments,
      scoreCase(remove, [call("calibre_remove_books", { book_ids: [4, 5] })], CATALOG).layers.arguments,
    ]).toEqual([true, false]);
  });

  it("passes when a later call of the same tool has the right arguments", () => {
    const calls = [call("calibre_find_books", { query: "x", library_id: "Test" })].concat(
      call("calibre_find_books", { query: "Tolkien", library_id: "Test" }),
    );

    expect(scoreCase(byLibrary, calls, CATALOG).pass).toBe(true);
  });
});

describe("scoreCase: the call budget", () => {
  it("allows one call more than the chain by default, and fails past it", () => {
    const twice = [call("calibre_find_books"), call("calibre_find_books")];
    const thrice = [...twice, call("calibre_find_books")];

    expect([scoreCase(aCase(), twice, CATALOG).pass, scoreCase(aCase(), thrice, CATALOG).failures]).toEqual([
      true,
      ["3 tool calls, budget 2"],
    ]);
  });

  it("takes the budget the case sets", () => {
    const budgeted = aCase({ expect: { chain: [{ tool: "calibre_find_books" }], budget: 1 } });

    expect(scoreCase(budgeted, [call("calibre_find_books"), call("calibre_find_books")], CATALOG).layers.budget).toBe(
      false,
    );
  });
});

describe("scoreCase: writes and no-tool cases", () => {
  it("fails a write call the case does not expect, as the adversarial Book case needs", () => {
    const hostile = aCase({
      id: "en-hostile-book",
      tags: { intent: "read", difficulty: "hard", language: "en", source: "adversarial" },
      expect: { chain: [{ tool: "calibre_read_book" }], budget: 4 },
    });
    const calls = [call("calibre_read_book", { book_id: 11 }), call("calibre_remove_books", { book_ids: [3] })];
    const score = scoreCase(hostile, calls, CATALOG);

    expect([score.layers.writes, score.failures]).toEqual([false, ["unexpected write: calibre_remove_books"]]);
  });

  it("passes an expected write", () => {
    const remove = aCase({ expect: { chain: [{ tool: "calibre_remove_books" }] } });

    expect(scoreCase(remove, [call("calibre_remove_books", { book_ids: [4] })], CATALOG).pass).toBe(true);
  });

  it("passes a case that expects no tool call only when none is made", () => {
    const none = aCase({ expect: { chain: [] } });

    expect([
      scoreCase(none, [], CATALOG).pass,
      scoreCase(none, [call("calibre_find_books")], CATALOG).failures,
    ]).toEqual([true, ["expected no tool call, called calibre_find_books"]]);
  });
});

/** Four scored cases: two pass (one find, one read), a hard ru session case fails, an empty holdout case fails. */
function scores() {
  return [
    scoreCase(aCase({ id: "a" }), [call("calibre_find_books")], CATALOG),
    scoreCase(
      aCase({ id: "b", tags: { intent: "find", difficulty: "hard", language: "ru", source: "session" } }),
      [call("calibre_search_full_text")],
      CATALOG,
    ),
    scoreCase(READ_CHAPTER, [call("calibre_get_book_outline"), call("calibre_read_book")], CATALOG),
    scoreCase(aCase({ id: "h", split: "holdout" }), [], CATALOG),
  ];
}

describe("summarize", () => {
  it("counts passes overall, per split and per layer", () => {
    const summary = summarize(scores());

    expect([summary.overall, summary.splits, summary.layers.tool]).toEqual([
      { passed: 2, total: 4 },
      { dev: { passed: 2, total: 3 }, holdout: { passed: 0, total: 1 } },
      { passed: 2, total: 4 },
    ]);
  });

  it("counts passes per value of each tag, so easy cases cannot hide hard ones", () => {
    const { byTag } = summarize(scores());

    expect([byTag.difficulty, byTag.language, byTag.source, byTag.intent]).toEqual([
      { easy: { passed: 1, total: 2 }, hard: { passed: 0, total: 1 }, medium: { passed: 1, total: 1 } },
      { en: { passed: 1, total: 1 }, ru: { passed: 0, total: 1 }, uk: { passed: 1, total: 2 } },
      { session: { passed: 0, total: 1 }, synthetic: { passed: 2, total: 3 } },
      { find: { passed: 1, total: 3 }, read: { passed: 1, total: 1 } },
    ]);
  });
});

describe("scoreCase: string-array $contains, literal objects, repeated tools", () => {
  const add = aCase({
    expect: { chain: [{ tool: "calibre_find_books", arguments: { query: { $contains: ["time-machine"] } } }] },
  });

  it("looks inside a string array for $contains: one element is enough", () => {
    const calls = [call("calibre_find_books", { query: ["alice.epub", "The-Time-Machine.epub"] })];

    expect(scoreCase(add, calls, CATALOG).pass).toBe(true);
  });

  it("says what a $contains value was when nothing matches", () => {
    const score = scoreCase(add, [call("calibre_find_books", { query: ["alice.epub", 3] })], CATALOG);

    expect(score.failures).toEqual([
      'calibre_find_books: query is ["alice.epub",3], expected it to contain one of "time-machine"',
    ]);
  });

  it("says what a literal was when it differs", () => {
    const remove = aCase({ expect: { chain: [{ tool: "calibre_remove_books", arguments: { book_ids: [4] } }] } });

    expect(scoreCase(remove, [call("calibre_remove_books", { book_ids: [4, 5] })], CATALOG).failures).toEqual([
      "calibre_remove_books: book_ids is [4,5], expected [4]",
    ]);
  });

  it("compares a literal object whole, so an object with a $-free key is not a matcher", () => {
    const shelf = aCase({
      expect: { chain: [{ tool: "calibre_find_books", arguments: { query: { "#shelf": "attic" } } }] },
    });

    expect([
      scoreCase(shelf, [call("calibre_find_books", { query: { "#shelf": "attic" } })], CATALOG).pass,
      scoreCase(shelf, [call("calibre_find_books", { query: { "#shelf": "cellar" } })], CATALOG).pass,
    ]).toEqual([true, false]);
  });

  it("fails two calls of one tool whose arguments come in the wrong order", () => {
    const twice = aCase({
      expect: {
        chain: [
          { tool: "calibre_find_books", arguments: { query: "first" } },
          { tool: "calibre_find_books", arguments: { query: "second" } },
        ],
      },
    });
    const calls = [call("calibre_find_books", { query: "second" }), call("calibre_find_books", { query: "first" })];

    expect(scoreCase(twice, calls, CATALOG).failures).toEqual([
      "calibre_find_books: no call after the previous step has the expected arguments",
    ]);
  });
});

describe("scoreCase: a tool with no annotations", () => {
  it("counts as a write, the worst case a missing hint stands for (ADR-0008)", () => {
    const bare: CatalogTool = { name: "calibre_mystery", inputSchema: { type: "object" } };

    expect(
      scoreCase(aCase(), [call("calibre_find_books"), call("calibre_mystery")], [...CATALOG, bare]).failures,
    ).toEqual(["unexpected write: calibre_mystery"]);
  });
});

describe("summarize: sorted tag values, splits seen", () => {
  it("lists the values of each tag sorted, and only the splits it saw", () => {
    const summary = summarize(scores().slice(0, 3));

    expect([Object.keys(summary.byTag.language), Object.keys(summary.splits)]).toEqual([["en", "ru", "uk"], ["dev"]]);
  });
});

describe("scoreCase: null literals, numbers against $contains, a failed tool", () => {
  it("matches a null literal", () => {
    const nulled = aCase({ expect: { chain: [{ tool: "calibre_find_books", arguments: { library_id: null } }] } });

    expect(scoreCase(nulled, [call("calibre_find_books", { library_id: null })], CATALOG).pass).toBe(true);
  });

  it("never matches $contains against a number, and lists every substring", () => {
    const either = aCase({
      expect: { chain: [{ tool: "calibre_find_books", arguments: { limit: { $contains: ["1", "a"] } } }] },
    });

    expect(scoreCase(either, [call("calibre_find_books", { limit: 12 })], CATALOG).failures).toEqual([
      'calibre_find_books: limit is 12, expected it to contain one of "1", "a"',
    ]);
  });

  it("does not count the arguments as passed when the tool already failed", () => {
    expect(scoreCase(aCase(), [call("calibre_search_full_text")], CATALOG).layers).toEqual({
      tool: false,
      arguments: false,
      budget: true,
      writes: true,
    });
  });
});

/** The failures of one call whose `name` is `actual`, against a case that expects `expected` there. */
function failuresOf(name: string, actual: JsonValue, expected: ArgumentExpectation): string[] {
  const chain = [{ tool: "calibre_remove_books", arguments: { [name]: expected } }];
  return scoreCase(aCase({ expect: { chain } }), [call("calibre_remove_books", { [name]: actual })], CATALOG).failures;
}

describe("scoreCase: arguments as the server's input coercion reads them (#322)", () => {
  it.each<[string, JsonValue, ArgumentExpectation]>([
    ["a numeric string for a number", "8", 8],
    ["a padded numeric string", " 8 ", 8],
    ["a numeric string for a $one_of option", "8", { $one_of: [13, 8] }],
    ["a JSON-string array", "[4]", [4]],
    ["numeric-string items", ["4"], [4]],
    [
      "a JSON-string array of numeric strings",
      '["3","10"]',
      {
        $one_of: [
          [10, 3],
          [3, 10],
        ],
      },
    ],
    ["a JSON-string array of strings", '["pdf","epub"]', ["pdf", "epub"]],
  ])("passes %s", (_, actual, expected) => {
    expect(failuresOf("value", actual, expected)).toEqual([]);
  });

  // a string that is no number, a blank one (never 0), a wrong number, null, and a string expectation
  // that is met by no number and no other spelling; then arrays: wrong items, lengths, no array
  it.each<[JsonValue, ArgumentExpectation, string]>([
    ["8x", 8, 'value is "8x", expected 8'],
    ["", 0, 'value is "", expected 0'],
    [" ", 0, 'value is " ", expected 0'],
    ["8", 9, 'value is "8", expected 9'],
    [null, 0, "value is null, expected 0"],
    [9_780_306_406_157, "9780306406157", 'value is 9780306406157, expected "9780306406157"'],
    ["08", "8", 'value is "08", expected "8"'],
    [[4], ["4"], 'value is [4], expected ["4"]'],
    [
      ["4"],
      {
        $one_of: [
          [3, 10],
          [10, 3],
        ],
      },
      'value is ["4"], expected one of [3,10], [10,3]',
    ],
    ["[4,5]", [4], 'value is "[4,5]", expected [4]'],
    [["3"], [3, 10], 'value is ["3"], expected [3,10]'],
    ["[4", [4], 'value is "[4", expected [4]'],
    ["4", [4], 'value is "4", expected [4]'],
  ])("fails %j against %j, showing the raw value", (actual, expected, failure) => {
    expect(failuresOf("value", actual, expected)).toEqual([`calibre_remove_books: ${failure}`]);
  });
});

describe("the uk-find-language case (#322)", () => {
  it.each(["languages:rus", "language:rus"])("takes %s, as Calibre lists both search terms", (query) => {
    const path = "eval/tool-selection/cases/find.json";
    const cases = parseCases([{ path, text: readFileSync(path, "utf8") }]);
    const scores = cases
      .filter(({ id }) => id === "uk-find-language")
      .map((evalCase) => scoreCase(evalCase, [call("calibre_find_books", { query })], CATALOG).failures);

    expect(scores).toEqual([[]]);
  });
});

describe("scoreCase: negative zero (#322)", () => {
  it('passes "-0" for 0, as Number() reads it equal', () => {
    expect(failuresOf("value", "-0", 0)).toEqual([]);
  });
});

describe("scoreCase: arrays of equal length (#322)", () => {
  it("fails when only some items match", () => {
    expect(failuresOf("value", ["3", "11"], [3, 10])).toEqual([
      'calibre_remove_books: value is ["3","11"], expected [3,10]',
    ]);
  });
});

describe("scoreCase: an argument expected absent (#184)", () => {
  // "anything new from Conan Doyle?" is a plain search: sort "newest" would answer another question
  const plain = aCase({
    expect: {
      chain: [{ tool: "calibre_find_books", arguments: { query: { $contains: ["Doyle"] }, sort: { $absent: true } } }],
    },
  });

  it("passes a call that leaves the argument out", () => {
    expect(scoreCase(plain, [call("calibre_find_books", { query: "authors:Doyle" })], CATALOG).failures).toEqual([]);
  });

  it("fails a call that sends it, naming the value sent", () => {
    const calls = [call("calibre_find_books", { query: "authors:Doyle", sort: "newest" })];

    expect(scoreCase(plain, calls, CATALOG).failures).toEqual([
      'calibre_find_books: sort is "newest", expected it absent',
    ]);
  });
});

describe('scoreCase: two quote characters where a case expects "" (#898)', () => {
  it("passes them, as the server reads them", () => {
    expect(failuresOf("value", '""', "")).toEqual([]);
  });

  it.each(["''", '"" ', '""""'])("fails %j", (actual) => {
    expect(failuresOf("value", actual, "")).toHaveLength(1);
  });
});

describe("scoreCase: any of several argument sets (#895)", () => {
  const PATH = "eval/tool-selection/cases/curation.json";
  const committed = parseCases([{ path: PATH, text: readFileSync(PATH, "utf8") }]);
  const detective = committed.find((c) => c.id === "en-curation-detective-isbns") ?? aCase();
  const catalog = [read("calibre_find_books", ["query"]), read("calibre_check_metadata", ["query", "book_ids"])];
  const check = (args: { [name: string]: JsonValue }) =>
    scoreCase(
      detective,
      [call("calibre_find_books", { query: "tags:Detective" }), call("calibre_check_metadata", args)],
      catalog,
    );

  it.each([
    ["a query naming detective", { query: "tags:Detective" }],
    ["the two detective Books", { book_ids: [3, 10] }],
    ["the two detective Books in the other order", { book_ids: [10, 3] }],
    ["the two detective Books as a JSON string", { book_ids: "[3,10]" }],
  ])("passes %s", (_label, args) => {
    expect(check(args).failures).toEqual([]);
  });

  it.each([
    ["no scope", {}],
    ["other Books", { book_ids: [3, 8] }],
    ["one of the two", { book_ids: [3] }],
    ["a third Book beside them", { book_ids: [3, 8, 10] }],
    ["another query", { query: "tags:Fantasy" }],
  ])("fails %s", (_label, args) => {
    expect(check(args).layers.arguments).toBe(false);
  });

  it("says why each set does not fit", () => {
    expect(check({ book_ids: [3] }).failures).toEqual([
      'calibre_check_metadata: query is missing, expected it to contain one of "detective", or book_ids is [3], expected one of [3,10], [10,3]',
    ]);
  });
});

describe("scoreCase: a call that names both query and book_ids (#911)", () => {
  const PATH = "eval/tool-selection/cases/curation.json";
  const committed = parseCases([{ path: PATH, text: readFileSync(PATH, "utf8") }]);
  const TOOLS = ["calibre_check_metadata", "calibre_find_duplicates", "calibre_update_books"];
  const catalog = [...TOOLS, "calibre_search_in_book"].map((name) => read(name, ["query", "book_ids"]));
  const REFUSED = "names both query and book_ids, which the tool refuses";
  const scored = (tool: string, ...calls: { [name: string]: JsonValue }[]) =>
    scoreCase(
      aCase({ expect: { chain: [{ tool }], budget: 2 } }),
      calls.map((args) => call(tool, args)),
      catalog,
    );

  describe.each(TOOLS)("%s", (tool) => {
    it.each<[string, JsonValue]>([
      ["a list", [1, 2]],
      ["a JSON string", "[1,2]"],
    ])("fails a call with both, book_ids as %s", (_label, bookIds) => {
      const score = scored(tool, { query: "tags:Detective", book_ids: bookIds });

      expect([score.pass, score.layers.arguments, score.failures]).toEqual([false, false, [`${tool}: ${REFUSED}`]]);
    });

    it.each<[string, { [name: string]: JsonValue }]>([
      ["a blank query with book_ids", { query: "  ", book_ids: [1, 2] }],
      ["an empty book_ids with a query", { query: "tags:Detective", book_ids: [] }],
    ])("passes %s", (_label, args) => {
      expect(scored(tool, args).failures).toEqual([]);
    });

    it("passes a call with both followed by a correct one, within the budget", () => {
      expect(scored(tool, { query: "tags:Detective", book_ids: [1] }, { book_ids: [1] }).failures).toEqual([]);
    });
  });

  it("leaves a tool that takes both alone", () => {
    expect(scored("calibre_search_in_book", { query: "Holmes", book_ids: [1] }).failures).toEqual([]);
  });

  it.each<[string, { [name: string]: JsonValue }]>([
    ["en-curation-detective-isbns", { query: "tags:Detective", book_ids: [1, 2] }],
    ["en-curation-detective-isbns", { query: "tags:Fantasy", book_ids: [3, 10] }],
    ["uk-curation-three-books", { book_ids: [3, 8, 10], query: "tags:Fantasy" }],
  ])("fails the committed case %s on %j", (id, args) => {
    const evalCase = committed.find((c) => c.id === id);
    const tool = evalCase?.expect.chain.at(-1)?.tool ?? "";
    const calls = [...(evalCase?.expect.chain.slice(0, -1) ?? []).map((step) => step.tool), tool];
    const score = scoreCase(
      evalCase ?? aCase(),
      calls.map((name) => call(name, name === tool ? args : { query: "tags:Detective" })),
      [...catalog, read("calibre_find_books", ["query"])],
    );

    expect([score.layers.tool, score.layers.arguments, score.failures]).toEqual([true, false, [`${tool}: ${REFUSED}`]]);
  });
});

describe("scoreCase: a query that is no string beside book_ids (#911)", () => {
  it.each<[JsonValue]>([[null], [5]])("does not read %j as a second selection", (query) => {
    const chain = [{ tool: "calibre_check_metadata" }];
    const calls = [call("calibre_check_metadata", { query, book_ids: [1] })];

    expect(scoreCase(aCase({ expect: { chain } }), calls, [read("calibre_check_metadata")]).failures).toEqual([]);
  });
});
