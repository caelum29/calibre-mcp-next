// The committed detail cases (#660): they pass the case lint with the Book-set files beside them, are
// about 8, and cover the three languages. They are a dataset, so a test pins what the ticket asks of it.
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { lintAccuracyCases, parseDetailCases } from "../../../scripts/lib/tool-eval/accuracy-case.mjs";
import type { CaseFile } from "../../../scripts/lib/tool-eval/case.mjs";

const ROOT = join(import.meta.dirname, "..", "..", "..");
const ACCURACY_DIR = join(ROOT, "eval", "tool-selection", "query-accuracy");

const files: CaseFile[] = readdirSync(ACCURACY_DIR)
  .filter((name) => name.endsWith(".json"))
  .map((name) => join(ACCURACY_DIR, name))
  .map((path) => ({ path: relative(ROOT, path), text: readFileSync(path, "utf8") }));

const detail = () => parseDetailCases(files);

describe("the committed detail cases", () => {
  it("pass the case lint together with the Book-set cases", () => {
    expect(lintAccuracyCases(files)).toEqual([]);
  });

  it("are about 8, all in detail.json", () => {
    expect([detail().length, [...new Set(detail().map((c) => c.file))]]).toEqual([
      8,
      ["eval/tool-selection/query-accuracy/detail.json"],
    ]);
  });

  it("are in each of the three languages", () => {
    expect([...new Set(detail().map((c) => c.tags.language))].sort()).toEqual(["en", "ru", "uk"]);
  });
});
