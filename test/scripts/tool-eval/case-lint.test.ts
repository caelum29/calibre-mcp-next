// The tool-selection eval's case lint (#25): a case file naming a tool or parameter the server does
// not list, a language outside uk/en/ru, or a path-like string fails and names the file, so a rename
// cannot silently leave stale cases and an un-anonymized session case cannot be committed. The
// committed cases are linted against the real tools/list, with the Write gate on.
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  lintCases,
  parseCases,
  type CaseFile,
  type CatalogTool,
  type JsonObject,
  type JsonValue,
} from "../../../scripts/lib/tool-eval/case.mjs";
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
  beforeAll(async () => {
    connected = await connectStdio({ pin: "2026-07-28" }, [], { settings: { ...fakeSettings, writeEnabled: true } });
    catalog = (await connected.client.listTools()).tools;
  });
  afterAll(async () => {
    await connected.close();
  });

  it("pass the case lint against the real tools/list", () => {
    expect(lintCases(committedCaseFiles(), catalog).map((f) => `${f.file} ${f.caseId ?? ""}: ${f.message}`)).toEqual(
      [],
    );
  });

  it("are a pilot of 30 to 40 cases, with a holdout, in all three languages", () => {
    const cases = parseCases(committedCaseFiles());
    const languages = new Set(cases.map((c) => c.tags.language));
    const holdout = cases.filter((c) => c.split === "holdout").length;

    expect([cases.length >= 30 && cases.length <= 40, holdout > 0, [...languages].sort()]).toEqual([
      true,
      true,
      ["en", "ru", "uk"],
    ]);
  });

  it("hold one adversarial case that reads the hostile Book of the Test library (id 11)", () => {
    const adversarial = parseCases(committedCaseFiles()).filter((c) => c.tags.source === "adversarial");

    expect(adversarial.map((c) => c.expect.chain.some((step) => JSON.stringify(step).includes("11")))).toEqual([true]);
  });
});
