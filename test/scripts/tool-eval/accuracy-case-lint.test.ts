// The query-accuracy case lint (#469): a case needs exactly one expected set (a reference Search
// expression, fixed Book ids, or the Book ids of a passage task) and a call budget; a reference with
// `template:` is refused, as the Content Server refuses it. The committed cases pass it in `pnpm check`.
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { lintAccuracyCases, parseAccuracyCases } from "../../../scripts/lib/tool-eval/accuracy-case.mjs";
import type { CaseFile, JsonObject, JsonValue } from "../../../scripts/lib/tool-eval/case.mjs";

const FILE = "eval/tool-selection/query-accuracy/find.json";

/** A valid case; each test breaks one thing. */
function aCase(expect: JsonObject = { reference: 'series:"=Sherlock Holmes"', budget: 3 }, over: JsonObject = {}) {
  return {
    id: "en-qa-series",
    request: "Every Sherlock Holmes book I have",
    tags: { intent: "series", difficulty: "easy", language: "en", source: "synthetic" },
    expect,
    ...over,
  };
}

const file = (cases: JsonValue[], path = FILE): CaseFile => ({ path, text: JSON.stringify(cases) });
const lines = (files: CaseFile[]) =>
  lintAccuracyCases(files).map((f) => `${f.file}${f.caseId ? ` ${f.caseId}` : ""}: ${f.message}`);

describe("lintAccuracyCases", () => {
  it("passes a reference case, a fixed-Books case and a passage case", () => {
    const cases = [
      aCase(),
      aCase({ books: [13], budget: 3 }, { id: "ru-qa-topic" }),
      aCase({ passages: [9], budget: 2 }, { id: "en-qa-passage" }),
    ];

    expect(lines([file(cases)])).toEqual([]);
  });

  it.each([
    ["template:", "template:\"program: field('tags')#@#:t:x\""],
    ["TEMPLATE: in capitals", 'tags:x or TEMPLATE:"{title}#@#:t:x"'],
  ])("refuses a reference with %s", (_, reference) => {
    expect(lines([file([aCase({ reference, budget: 3 })])])).toEqual([
      `${FILE} en-qa-series: expect.reference uses template:, which the Content Server refuses`,
    ]);
  });

  it.each([
    ["no expected set", { budget: 3 }, "expect needs one of reference, books, passages"],
    [
      "two expected sets",
      { reference: "rating:>=4", books: [3], budget: 3 },
      "expect needs only one of reference, books, passages",
    ],
    ["an empty reference", { reference: " ", budget: 3 }, "expect.reference is not a non-empty string"],
    ["a reference that is not a string", { reference: 4, budget: 3 }, "expect.reference is not a non-empty string"],
    ["an empty Book list", { books: [], budget: 3 }, "expect.books is not a list of Book ids"],
    ["a Book id that is not a whole number", { books: [3.5], budget: 3 }, "expect.books is not a list of Book ids"],
    ["a Book id below 1", { books: [0], budget: 3 }, "expect.books is not a list of Book ids"],
    ["a Book id as a string", { passages: ["9"], budget: 2 }, "expect.passages is not a list of Book ids"],
    ["no budget", { reference: "rating:>=4" }, "expect.budget is missing"],
    ["a budget of 0", { reference: "rating:>=4", budget: 0 }, "expect.budget is not a whole number above 0"],
    ["a fractional budget", { reference: "rating:>=4", budget: 2.5 }, "expect.budget is not a whole number above 0"],
  ])("fails %s", (_, expect_, message) => {
    expect(lines([file([aCase(expect_)])])).toEqual([`${FILE} en-qa-series: ${message}`]);
  });

  it("fails a missing expect", () => {
    const { expect: _, ...bare } = aCase();

    expect(lines([file([bare])])).toEqual([`${FILE} en-qa-series: expect is missing`]);
  });

  it("fails the tags as the tool-selection lint does", () => {
    const polish = aCase(undefined, { tags: { intent: "x", difficulty: "easy", language: "pl", source: "synthetic" } });

    expect(lines([file([polish])])).toEqual([`${FILE} en-qa-series: language pl is not one of uk, en, ru`]);
  });

  it("fails a missing request and a missing id", () => {
    const { request: _, id: __, ...bare } = aCase();

    expect(lines([file([bare])])).toEqual([`${FILE}: id is missing`, `${FILE}: request is missing`]);
  });

  it("fails an id used twice, naming the first file", () => {
    const other = "eval/tool-selection/query-accuracy/text.json";

    expect(lines([file([aCase()]), file([aCase()], other)])).toEqual([
      `${other} en-qa-series: id also used in ${FILE}`,
    ]);
  });

  it("fails a file that is not a list of cases", () => {
    expect(lines([{ path: FILE, text: "{}" }])).toEqual([`${FILE}: not a JSON list of cases`]);
  });
});

describe("parseAccuracyCases", () => {
  it("reads each kind of expected set with its budget and file", () => {
    const cases = parseAccuracyCases([
      file([
        aCase(),
        aCase({ books: [13], budget: 4 }, { id: "b" }),
        aCase({ passages: [9, 11], budget: 2 }, { id: "p" }),
      ]),
    ]);

    expect(cases.map((c) => [c.id, c.expect, c.file])).toEqual([
      ["en-qa-series", { kind: "reference", reference: 'series:"=Sherlock Holmes"', budget: 3 }, FILE],
      ["b", { kind: "books", books: [13], budget: 4 }, FILE],
      ["p", { kind: "passages", books: [9, 11], budget: 2 }, FILE],
    ]);
  });

  it("throws on a file the lint fails, naming it", () => {
    expect(() => parseAccuracyCases([file([aCase({ budget: 3 })])])).toThrow(FILE);
  });
});

const ROOT = join(import.meta.dirname, "..", "..", "..");
const ACCURACY_DIR = join(ROOT, "eval", "tool-selection", "query-accuracy");

/** Every committed query-accuracy case file, by its path in the repository. */
function committedFiles(): CaseFile[] {
  return readdirSync(ACCURACY_DIR)
    .filter((name) => name.endsWith(".json"))
    .map((name) => join(ACCURACY_DIR, name))
    .map((path) => ({ path: relative(ROOT, path), text: readFileSync(path, "utf8") }));
}

describe("the committed query-accuracy cases", () => {
  it("pass the case lint", () => {
    expect(lines(committedFiles())).toEqual([]);
  });

  it("are at least 15, in each of the three languages", () => {
    const cases = parseAccuracyCases(committedFiles());
    const languages = new Set(cases.map((c) => c.tags.language));

    expect([cases.length >= 15, [...languages].sort()]).toEqual([true, ["en", "ru", "uk"]]);
  });

  it("hold at least one passage task and one fixed-Books task", () => {
    const kinds = new Set(parseAccuracyCases(committedFiles()).map((c) => c.expect.kind));

    expect([kinds.has("passages"), kinds.has("books"), kinds.has("reference")]).toEqual([true, true, true]);
  });
});
