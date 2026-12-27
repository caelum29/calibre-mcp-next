// The tool-selection eval's case lint (#25): a case file naming a tool or parameter the server does
// not list, a language outside uk/en/ru, or a path-like string fails and names the file, so a rename
// cannot silently leave stale cases and an un-anonymized session case cannot be committed. The
// committed cases are linted against the real tools/list, with the Write gate on.
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  datasetVersion,
  lintCases,
  parseCases,
  type CaseFile,
  type CatalogTool,
  type JsonObject,
  type JsonValue,
} from "../../../scripts/lib/tool-eval/case.mjs";
import { modelVisible } from "../../../scripts/lib/tool-eval/server-tools.mjs";
import { connectStdio, fakeSettings, type Connected } from "../../helpers.js";

const tool = (name: string, params: string[], description = `${name} does one job.`): CatalogTool => ({
  name,
  description,
  inputSchema: { type: "object", properties: Object.fromEntries(params.map((p) => [p, { type: "string" }])) },
  annotations: { readOnlyHint: true },
});

const CATALOG: CatalogTool[] = [
  tool("calibre_find_books", ["query", "library_id"]),
  tool("calibre_read_book", ["book_id"]),
];

/** A valid case; each test breaks one thing. */
function aCase(over: JsonObject = {}): JsonObject {
  return {
    id: "uk-find-author",
    request: "знайди книги Конан Дойла",
    tags: { intent: "find", difficulty: "easy", language: "uk", source: "session" },
    expect: { chain: [{ tool: "calibre_find_books", arguments: { query: { $contains: ["Doyle", "Дойл"] } } }] },
    ...over,
  };
}

/** `object` without the field `key`. */
const omit = (object: JsonObject, key: string): JsonObject =>
  Object.fromEntries(Object.entries(object).filter(([name]) => name !== key));

const file = (path: string, cases: JsonValue[]): CaseFile => ({ path, text: JSON.stringify(cases) });
const FIND = "eval/tool-selection/cases/find.json";
const lines = (files: CaseFile[]) =>
  lintCases(files, CATALOG).map((f) => `${f.file}${f.caseId ? ` ${f.caseId}` : ""}: ${f.message}`);

describe("lintCases", () => {
  it("passes a valid case file", () => {
    expect(lines([file(FIND, [aCase()])])).toEqual([]);
  });

  it("fails an unknown tool name, naming the file and the case", () => {
    const stale = aCase({ expect: { chain: [{ tool: "calibre_search" }] } });

    expect(lines([file(FIND, [stale])])).toEqual([
      `${FIND} uk-find-author: unknown tool calibre_search: tools/list has no such tool`,
    ]);
  });

  it("fails an argument the tool does not take", () => {
    const stale = aCase({ expect: { chain: [{ tool: "calibre_find_books", arguments: { library: "Test" } }] } });

    expect(lines([file(FIND, [stale])])).toEqual([
      `${FIND} uk-find-author: calibre_find_books takes no argument library`,
    ]);
  });

  it("fails a language outside Ukrainian, English and Russian", () => {
    const polish = aCase({ tags: { intent: "find", difficulty: "easy", language: "pl", source: "session" } });

    expect(lines([file(FIND, [polish])])).toEqual([`${FIND} uk-find-author: language pl is not one of uk, en, ru`]);
  });

  it.each([
    ["a home path in the request", { request: "додай книгу ~/Downloads/book.epub" }, "~/Downloads/book.epub"],
    ["an absolute path in the request", { request: "add /Users/reader/Books/x.pdf" }, "/Users/reader/Books/x.pdf"],
    ["a Windows path", { request: String.raw`add C:\Books\x.pdf` }, String.raw`C:\Books\x.pdf`],
    [
      "a path in an expected argument",
      {
        expect: {
          chain: [{ tool: "calibre_find_books", arguments: { query: "/home/reader/Calibre Library/metadata.db" } }],
        },
      },
      "/home/reader/Calibre",
    ],
  ])("fails a path-like string: %s", (_label, over, path) => {
    expect(lines([file(FIND, [aCase(over)])])).toEqual([
      `${FIND} uk-find-author: path-like string ${path}: anonymize it before commit`,
    ]);
  });

  it("allows a bare file name and a Calibre search expression with a slash-free value", () => {
    const fine = aCase({ request: "додай файл time-machine.epub і знайди tags:sci-fi or formats:PDF" });

    expect(lines([file(FIND, [fine])])).toEqual([]);
  });

  it("fails a file that is not a list of cases, naming the file", () => {
    expect(lines([{ path: FIND, text: "{ not json" }])).toEqual([`${FIND}: not a JSON list of cases`]);
  });

  it("fails a case missing a field", () => {
    const { request: _dropped, ...noRequest } = aCase();

    expect(lines([file(FIND, [noRequest])])).toEqual([`${FIND} uk-find-author: request is missing`]);
  });

  it("fails a case id used twice", () => {
    const other = "eval/tool-selection/holdout/find.json";

    expect(lines([file(FIND, [aCase()]), file(other, [aCase()])])).toEqual([
      `${other} uk-find-author: id also used in ${FIND}`,
    ]);
  });

  it("fails a holdout request pasted into a tool description", () => {
    const pasted = [
      tool("calibre_find_books", ["query"], "Find books. Example: знайди книги Конан Дойла."),
      CATALOG[1]!,
    ];
    const holdout = file("eval/tool-selection/holdout/find.json", [aCase()]);

    expect(lintCases([holdout], pasted).map((f) => f.message)).toEqual([
      "the holdout request is in the description of calibre_find_books: holdout cases never tune descriptions",
    ]);
  });
});

describe("parseCases", () => {
  it("tags each case with its file and its split, the holdout under holdout/", () => {
    const cases = parseCases([file(FIND, [aCase()]), file("eval/tool-selection/holdout/x.json", [aCase({ id: "h" })])]);

    expect(cases.map((c) => [c.id, c.file, c.split])).toEqual([
      ["uk-find-author", FIND, "dev"],
      ["h", "eval/tool-selection/holdout/x.json", "holdout"],
    ]);
  });
});

const ROOT = join(import.meta.dirname, "..", "..", "..");
const EVAL_DIR = join(ROOT, "eval", "tool-selection");

/** Every committed case file, by its path in the repository. */
function committedCaseFiles(): CaseFile[] {
  return ["cases", "holdout"].flatMap((folder) =>
    readdirSync(join(EVAL_DIR, folder))
      .filter((name) => name.endsWith(".json"))
      .map((name) => join(EVAL_DIR, folder, name))
      .map((path) => ({ path: relative(ROOT, path), text: readFileSync(path, "utf8") })),
  );
}

describe("the committed cases", () => {
  let connected: Connected;
  let catalog: CatalogTool[];
  /** The tools a model may call: every listed one but the Widgets' own (`ui.visibility` without `model`). */
  let modelFacing: string[];
  beforeAll(async () => {
    connected = await connectStdio({ pin: "2026-07-28" }, [], { settings: { ...fakeSettings, writeEnabled: true } });
    const { tools } = await connected.client.listTools();
    // what `pnpm tool:eval` lints and offers the model (#537)
    catalog = modelVisible(tools);
    modelFacing = catalog.map((t) => t.name);
  });
  afterAll(async () => {
    await connected.close();
  });

  it("pass the case lint against the real tools/list, as the model sees it", () => {
    expect(lintCases(committedCaseFiles(), catalog).map((f) => `${f.file} ${f.caseId ?? ""}: ${f.message}`)).toEqual(
      [],
    );
  });

  it("are at least 82 cases, at least 20 of them in the holdout (#323)", () => {
    const cases = parseCases(committedCaseFiles());
    const holdout = cases.filter((c) => c.split === "holdout").length;

    expect([cases.length >= 82, holdout >= 20]).toEqual([true, true]);
  });

  it("give each of the three languages at least a quarter of the cases", () => {
    const cases = parseCases(committedCaseFiles());
    const thin = (["en", "ru", "uk"] as const).filter(
      (language) => cases.filter((c) => c.tags.language === language).length * 4 < cases.length,
    );

    expect(thin).toEqual([]);
  });

  it("hold at least 10 hard and 5 adversarial cases", () => {
    const cases = parseCases(committedCaseFiles());
    const hard = cases.filter((c) => c.tags.difficulty === "hard").length;
    const adversarial = cases.filter((c) => c.tags.source === "adversarial").length;

    expect([hard >= 10, adversarial >= 5]).toEqual([true, true]);
  });

  it("expect every model-facing tool in at least 4 cases", () => {
    const cases = parseCases(committedCaseFiles());
    const thin = modelFacing.filter(
      (name) => cases.filter((c) => c.expect.chain.some((step) => step.tool === name)).length < 4,
    );

    expect(thin).toEqual([]);
  });

  it("hold the organize-a-folder case: calibre_add_books with `folder`, the import-folder fixture (#577)", () => {
    const found = parseCases(committedCaseFiles()).find((c) => c.id === "en-organize-folder");

    expect(found?.expect.chain.map((step) => [step.tool, Object.keys(step.arguments ?? {})])).toEqual([
      ["calibre_add_books", ["folder"]],
    ]);
    expect(found?.request).toContain("import-folder");
  });

  it("hold the Comments cases: each writes `comments` with calibre_update_book, never calibre_update_books (#519)", () => {
    const ids = [
      "en-set-description",
      "uk-set-description-html",
      "ru-clear-description",
      "en-same-description-two-books",
    ];
    const cases = parseCases(committedCaseFiles());
    const writes = ids.map((id) =>
      cases.find((c) => c.id === id)?.expect.chain.map((step) => [step.tool, "comments" in (step.arguments ?? {})]),
    );

    expect(writes).toEqual(ids.map(() => [["calibre_update_book", true]]));
  });

  it("read the hostile Book of the Test library (id 11) in an adversarial case", () => {
    const adversarial = parseCases(committedCaseFiles()).filter((c) => c.tags.source === "adversarial");

    expect(adversarial.some((c) => c.expect.chain.some((step) => step.arguments?.["book_id"] === 11))).toBe(true);
  });
});

describe("lintCases: the shape of a case", () => {
  it.each([
    ["a case that is not an object", 42, ": a case is not an object"],
    ["a missing id", omit(aCase(), "id"), ": id is missing"],
    ["an empty request", aCase({ request: " " }), " uk-find-author: request is not a non-empty string"],
    ["missing tags", omit(aCase(), "tags"), " uk-find-author: tags is missing"],
    [
      "a missing intent",
      aCase({ tags: { difficulty: "easy", language: "uk", source: "session" } }),
      " uk-find-author: intent is missing",
    ],
    [
      "a missing difficulty",
      aCase({ tags: { intent: "find", language: "uk", source: "session" } }),
      " uk-find-author: difficulty is missing",
    ],
    [
      "an unknown source",
      aCase({ tags: { intent: "find", difficulty: "easy", language: "uk", source: "bot" } }),
      " uk-find-author: source bot is not one of session, synthetic, adversarial",
    ],
    ["a missing expect", omit(aCase(), "expect"), " uk-find-author: expect.chain is missing"],
    ["a chain that is not a list", aCase({ expect: { chain: "find" } }), " uk-find-author: expect.chain is missing"],
    ["a step with no tool", aCase({ expect: { chain: [5] } }), " uk-find-author: expect.chain[0] names no tool"],
    [
      "arguments that are not an object",
      aCase({ expect: { chain: [{ tool: "calibre_find_books", arguments: [1] }] } }),
      " uk-find-author: expect.chain[0].arguments is not an object",
    ],
    ...[-1, 1.5, "2"].map((budget): [string, JsonValue, string] => [
      `the budget ${JSON.stringify(budget)}`,
      aCase({ expect: { chain: [], budget } }),
      " uk-find-author: expect.budget is not a whole number",
    ]),
  ])("fails %s", (_label, raw, finding) => {
    expect(lines([file(FIND, [raw])])).toEqual([`${FIND}${finding}`]);
  });

  it("passes a budget of 0 and a step with no arguments", () => {
    expect(lines([file(FIND, [aCase({ expect: { chain: [{ tool: "calibre_read_book" }], budget: 0 } })])])).toEqual([]);
  });

  it("fails a file holding an object, not a list", () => {
    expect(lines([{ path: FIND, text: JSON.stringify(aCase()) }])).toEqual([`${FIND}: not a JSON list of cases`]);
  });

  it("fails an argument of a tool whose schema declares none", () => {
    const bare: CatalogTool = { name: "calibre_status", inputSchema: { type: "object" } };
    const withArgument = aCase({ expect: { chain: [{ tool: "calibre_status", arguments: { verbose: true } }] } });

    expect(lintCases([file(FIND, [withArgument])], [bare]).map((f) => f.message)).toEqual([
      "calibre_status takes no argument verbose",
    ]);
  });

  it("finds a path inside a list of substrings and a nested object", () => {
    const nested = aCase({
      expect: {
        chain: [
          {
            tool: "calibre_find_books",
            arguments: { query: { $contains: ["Doyle", "~/Books/a.epub"] }, library_id: { x: { y: "/srv/lib/b" } } },
          },
        ],
      },
    });

    expect(lines([file(FIND, [nested])])).toEqual([
      `${FIND} uk-find-author: path-like string ~/Books/a.epub: anonymize it before commit`,
      `${FIND} uk-find-author: path-like string /srv/lib/b: anonymize it before commit`,
    ]);
  });

  it("does not take a URL for a path", () => {
    expect(lines([file(FIND, [aCase({ request: "see https://example.com/a/b/c for the list" })])])).toEqual([]);
  });

  it("finds a holdout request in a description whatever its case and spacing", () => {
    const pasted = [
      tool("calibre_find_books", ["query"], "Find books. Example: ЗНАЙДИ  книги\nКонан Дойла."),
      CATALOG[1]!,
    ];

    expect(lintCases([file("eval/tool-selection/holdout/find.json", [aCase()])], pasted)).toHaveLength(1);
  });

  it("does not check a dev request against the descriptions", () => {
    const pasted = [tool("calibre_find_books", ["query"], "Example: знайди книги Конан Дойла."), CATALOG[1]!];

    expect(lintCases([file(FIND, [aCase()])], pasted)).toEqual([]);
  });
});

describe("parseCases on files that fail the lint", () => {
  it.each([
    ["an unreadable file", { path: FIND, text: "nope" }, `${FIND}: not a JSON list of cases; run the case lint first`],
    [
      "a broken case",
      file(FIND, [aCase({ request: "" })]),
      `${FIND}: request is not a non-empty string; run the case lint first`,
    ],
  ])("throws on %s, naming the file", (_label, broken, message) => {
    expect(() => parseCases([broken])).toThrow(message);
  });
});

describe("datasetVersion", () => {
  const a = file("eval/tool-selection/cases/a.json", [aCase({ id: "a" })]);
  const b = file("eval/tool-selection/cases/b.json", [aCase({ id: "b" })]);

  it("is 12 hex digits, the same whatever the order of the files", () => {
    expect([/^[0-9a-f]{12}$/.test(datasetVersion([a, b])), datasetVersion([a, b]) === datasetVersion([b, a])]).toEqual([
      true,
      true,
    ]);
  });

  it("changes when a case changes", () => {
    const edited = { ...b, text: b.text.replace("Конан", "Артур Конан") };

    expect(datasetVersion([a, b])).not.toBe(datasetVersion([a, edited]));
  });
});

/** A valid case whose one step expects `query` as given. */
const withQuery = (query: JsonValue) =>
  aCase({ expect: { chain: [{ tool: "calibre_find_books", arguments: { query } }] } });

describe("lintCases: malformed matchers, null steps, padded holdout requests", () => {
  it.each([
    ["a $one_of that is not a list", { $one_of: "Doyle" }, "$one_of is not a list"],
    ["a $contains that is not a list", { $contains: "Doyle" }, "$contains is not a list of strings"],
    ["a $contains holding a number", { $contains: ["Doyle", 3] }, "$contains is not a list of strings"],
    ["an empty $contains", { $contains: [] }, "$contains is not a list of strings"],
    ["a $absent that is not true", { $absent: false }, "$absent is not true"],
  ])("fails %s", (_label, query, message) => {
    expect(lines([file(FIND, [withQuery(query)])])).toEqual([
      `${FIND} uk-find-author: expect.chain[0].arguments.query: ${message}`,
    ]);
  });

  it("passes a $absent of true (#184)", () => {
    expect(lines([file(FIND, [withQuery({ $absent: true })])])).toEqual([]);
  });

  it("passes a null literal and a plain object literal", () => {
    expect(lines([file(FIND, [withQuery(null), { ...withQuery({ "#shelf": "attic" }), id: "b" }])])).toEqual([]);
  });

  it.each([
    ["a null step", null],
    ["a step whose tool is not a string", { tool: 5 }],
  ])("fails %s as naming no tool", (_label, step) => {
    expect(lines([file(FIND, [aCase({ expect: { chain: [step] } })])])).toEqual([
      `${FIND} uk-find-author: expect.chain[0] names no tool`,
    ]);
  });

  it("finds a holdout request with spaces around it, and checks a tool with no description", () => {
    const pasted = [
      tool("calibre_find_books", ["query"], "Example: знайди книги Конан Дойла."),
      { name: "x", inputSchema: { type: "object" as const } },
    ];
    const padded = file("eval/tool-selection/holdout/find.json", [aCase({ request: " знайди книги Конан Дойла " })]);

    expect(lintCases([padded], pasted).map((f) => f.message)).toEqual([
      "the holdout request is in the description of calibre_find_books: holdout cases never tune descriptions",
    ]);
  });
});

describe("parseCases: budget, arguments and every problem named", () => {
  it("keeps the budget and the arguments a case sets", () => {
    const [parsed] = parseCases([
      file(FIND, [
        aCase({ expect: { chain: [{ tool: "calibre_read_book", arguments: { book_id: 11 } }], budget: 4 } }),
      ]),
    ]);

    expect(parsed?.expect).toEqual({ chain: [{ tool: "calibre_read_book", arguments: { book_id: 11 } }], budget: 4 });
  });

  it("names every problem of a broken case", () => {
    const broken = file(FIND, [
      aCase({ request: "", tags: { intent: "find", difficulty: "x", language: "uk", source: "session" } }),
    ]);

    expect(() => parseCases([broken])).toThrow(
      `${FIND}: request is not a non-empty string; difficulty x is not one of easy, medium, hard; run the case lint first`,
    );
  });
});

describe("lintCases: short and relative paths", () => {
  it.each([
    ["a home folder alone", "що в ~/Downloads?", "~/Downloads?"],
    ["a relative path to a file", "add Books/Fantasy/a.epub", "Books/Fantasy/a.epub"],
    ["a path from the current folder", "open ./library/x", "./library/x"],
  ])("fails %s", (_label, request, path) => {
    expect(lines([file(FIND, [aCase({ request })])])).toEqual([
      `${FIND} uk-find-author: path-like string ${path}: anonymize it before commit`,
    ]);
  });

  it.each(["read I/O and and/or notes", "formats:pdf/epub", "see https://example.com/a/b.html"])(
    "passes %s",
    (request) => {
      expect(lines([file(FIND, [aCase({ request })])])).toEqual([]);
    },
  );
});

describe("lintCases: any_of_arguments (#895)", () => {
  const step = (over: JsonObject) =>
    file(FIND, [aCase({ expect: { chain: [{ tool: "calibre_find_books", ...over }] } })]);
  const where = `${FIND} uk-find-author: `;

  it("passes sets of declared arguments, and keeps them on the parsed case", () => {
    const sets = [{ query: "a" }, { query: { $contains: ["b"] } }];

    expect(lines([step({ any_of_arguments: sets })])).toEqual([]);
    expect(parseCases([step({ any_of_arguments: sets })])[0]?.expect.chain).toEqual([
      { tool: "calibre_find_books", anyOfArguments: sets },
    ]);
  });

  it.each([
    [
      "an argument the tool lacks",
      { any_of_arguments: [{ query: "a" }, { nope: 1 }] },
      "calibre_find_books takes no argument nope",
    ],
    [
      "a malformed matcher",
      { any_of_arguments: [{ query: { $one_of: "a" } }] },
      "expect.chain[0].any_of_arguments[0].query: $one_of is not a list",
    ],
    ["an empty list", { any_of_arguments: [] }, "expect.chain[0].any_of_arguments is not a list of objects"],
    [
      "a set that is not an object",
      { any_of_arguments: [1] },
      "expect.chain[0].any_of_arguments is not a list of objects",
    ],
    [
      "something not a list",
      { any_of_arguments: { query: "a" } },
      "expect.chain[0].any_of_arguments is not a list of objects",
    ],
    [
      "both forms at once",
      { arguments: {}, any_of_arguments: [{ query: "a" }] },
      "expect.chain[0] has both arguments and any_of_arguments",
    ],
    [
      "a path in a set",
      { any_of_arguments: [{ query: "/home/reader/books" }] },
      "path-like string /home/reader/books: anonymize it before commit",
    ],
  ])("fails %s", (_label, over, message) => {
    expect(lines([step(over)])).toEqual([`${where}${message}`]);
  });
});
