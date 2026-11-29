// `pnpm red` (#167), its pure part: the command line, vitest's JSON reporter output read into per-file
// results and totals, and the verdict on whether each named test fails on the base commit.
import { describe, expect, it } from "vitest";
import { countLine, redArgs, redReport, vitestRun, type VitestRun } from "../../scripts/lib/red.mjs";

const ROOT = "/tmp/pnpm-red-x/base";

/** vitest's JSON report, as `--reporter=json` writes it: absolute paths, Jest-style counters. */
const REPORT = JSON.stringify({
  numTotalTestSuites: 3,
  numTotalTests: 5,
  numPassedTests: 1,
  numFailedTests: 1,
  numPendingTests: 2,
  numTodoTests: 1,
  success: false,
  testResults: [
    // a file that throws on import fails with no test results at all
    { name: `${ROOT}/test/broken.test.ts`, status: "failed", message: "boom", assertionResults: [] },
    { name: `${ROOT}/test/a/fail.test.ts`, status: "failed", message: "", assertionResults: [{}, {}] },
    { name: `${ROOT}/test/skip.test.ts`, status: "passed", message: "", assertionResults: [{}, {}, {}] },
  ],
});

const run = (files: VitestRun["files"]): VitestRun => ({
  files,
  totals: { files: Object.keys(files).length, passed: 0, failed: 0, skipped: 0 },
});

describe("vitestRun", () => {
  it("reads each file's result by its path under the root, and the totals", () => {
    expect(vitestRun(REPORT, ROOT)).toEqual({
      files: { "test/broken.test.ts": "failed", "test/a/fail.test.ts": "failed", "test/skip.test.ts": "passed" },
      totals: { files: 3, passed: 1, failed: 1, skipped: 3 },
    });
  });

  it("reads a run that found no test file as no files and zero totals", () => {
    const empty = JSON.stringify({
      numPassedTests: 0,
      numFailedTests: 0,
      numPendingTests: 0,
      numTodoTests: 0,
      testResults: [],
    });
    expect(vitestRun(empty, ROOT)).toEqual({ files: {}, totals: { files: 0, passed: 0, failed: 0, skipped: 0 } });
  });
});

describe("redReport, one run", () => {
  it("exits 0 when every named file fails on the base", () => {
    const report = redReport({
      base: "abc1234",
      files: ["test/a.test.ts", "test/b.test.ts"],
      runs: [run({ "test/a.test.ts": "failed", "test/b.test.ts": "failed" })],
    });
    expect(report).toEqual({
      code: 0,
      lines: [
        "test/a.test.ts: fails on base",
        "test/b.test.ts: fails on base",
        "red: every named file fails on base abc1234",
      ],
    });
  });

  it("exits 1 when a named file passes on the base or vitest did not run it", () => {
    const report = redReport({
      base: "abc1234",
      files: ["test/a.test.ts", "test/b.test.ts", "test/c.test.ts"],
      runs: [run({ "test/a.test.ts": "failed", "test/b.test.ts": "passed" })],
    });
    expect(report).toEqual({
      code: 1,
      lines: [
        "test/a.test.ts: fails on base",
        "test/b.test.ts: passes on base",
        "test/c.test.ts: not run on base",
        "red: 2 of 3 named files did not fail on base abc1234",
      ],
    });
  });

  it("ignores files vitest ran that were not named", () => {
    const report = redReport({
      base: "abc1234",
      files: ["test/a.test.ts"],
      runs: [run({ "test/a.test.ts": "failed", "test/other/a.test.ts": "passed" })],
    });
    expect(report.code).toBe(0);
  });
});

describe("redReport, repeated runs (the flake probe)", () => {
  it("counts the runs each file failed in, and exits 0 only when it failed in all of them", () => {
    const report = redReport({
      base: "abc1234",
      files: ["test/a.test.ts", "test/flaky.test.ts"],
      runs: [
        run({ "test/a.test.ts": "failed", "test/flaky.test.ts": "failed" }),
        run({ "test/a.test.ts": "failed", "test/flaky.test.ts": "passed" }),
        run({ "test/a.test.ts": "failed", "test/flaky.test.ts": "failed" }),
      ],
    });
    expect(report).toEqual({
      code: 1,
      lines: [
        "test/a.test.ts: failed 3 of 3 runs on base",
        "test/flaky.test.ts: failed 2 of 3 runs on base",
        "red: 1 of 2 named files did not fail on base abc1234 in all 3 runs",
      ],
    });
  });

  it("names the runs a file was not run in", () => {
    const report = redReport({
      base: "abc1234",
      files: ["test/a.test.ts"],
      runs: [run({ "test/a.test.ts": "failed" }), run({})],
    });
    expect(report.lines[0]).toBe("test/a.test.ts: failed 1 of 2 runs on base, not run in 1");
  });

  it("exits 0 when every file failed in every run", () => {
    const failed = run({ "test/a.test.ts": "failed" });
    const report = redReport({ base: "abc1234", files: ["test/a.test.ts"], runs: [failed, failed] });
    expect(report).toEqual({
      code: 0,
      lines: [
        "test/a.test.ts: failed 2 of 2 runs on base",
        "red: every named file fails on base abc1234 in all 2 runs",
      ],
    });
  });
});

describe("countLine", () => {
  it("prints the base and its totals in one line", () => {
    expect(countLine("abc1234", { files: 3, passed: 10, failed: 1, skipped: 2 })).toBe(
      "base abc1234: 3 test files, 10 passed, 1 failed, 2 skipped",
    );
  });
});

describe("redArgs", () => {
  it("takes the named files, run once", () => {
    expect(redArgs(["test/a.test.ts", "test/b.test.ts"])).toEqual({
      mode: "files",
      files: ["test/a.test.ts", "test/b.test.ts"],
      repeat: 1,
    });
  });

  it("takes --repeat <n> before or after the files", () => {
    expect([redArgs(["--repeat", "8", "test/a.test.ts"]), redArgs(["test/a.test.ts", "--repeat=2"])]).toEqual([
      { mode: "files", files: ["test/a.test.ts"], repeat: 8 },
      { mode: "files", files: ["test/a.test.ts"], repeat: 2 },
    ]);
  });

  it("takes a --repeat of more than one digit, and refuses one with trailing letters", () => {
    expect([redArgs(["--repeat", "12", "test/a.test.ts"]), redArgs(["--repeat", "2x", "test/a.test.ts"])]).toEqual([
      { mode: "files", files: ["test/a.test.ts"], repeat: 12 },
      { mode: "usage", reason: "--repeat takes a whole number of runs from 1 up, not 2x" },
    ]);
  });

  it("takes --count alone", () => {
    expect(redArgs(["--count"])).toEqual({ mode: "count" });
  });

  it.each([
    [[], "name at least one test file, or pass --count"],
    [["--count", "test/a.test.ts"], "--count takes no test files and no --repeat"],
    [["--count", "--repeat", "2"], "--count takes no test files and no --repeat"],
    [["--repeat", "0", "test/a.test.ts"], "--repeat takes a whole number of runs from 1 up, not 0"],
    [["--repeat", "2.5", "test/a.test.ts"], "--repeat takes a whole number of runs from 1 up, not 2.5"],
    [["--repeat", "x", "test/a.test.ts"], "--repeat takes a whole number of runs from 1 up, not x"],
    [["--repeat", "2"], "name at least one test file, or pass --count"],
  ])("refuses %j: %s", (argv, reason) => {
    expect(redArgs(argv)).toEqual({ mode: "usage", reason });
  });

  it("refuses an unknown option with parseArgs' message", () => {
    expect(redArgs(["--cuont"])).toEqual({ mode: "usage", reason: expect.stringContaining("--cuont") });
  });
});
