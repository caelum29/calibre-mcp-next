// CI fails a test that took more than half of its timeout, so a slow runner cannot tip a green test
// over its timeout on main (#366: PR #359's 500-Book tests ran 4962 ms against 5000 ms and went red
// on the next runner). The check and the records the reporter writes, in process so a mutation run sees them.
import { describe, expect, it } from "vitest";
import { durationRecords, slowTestCheck } from "../../scripts/lib/slow-tests.mjs";

/** A record on `test/tools/a.test.ts` unless it names another file. */
const record = (name: string, [durationMs, timeoutMs]: [number, number], file = "test/tools/a.test.ts") => ({
  file,
  name,
  durationMs,
  timeoutMs,
});

describe("slowTestCheck (#366)", () => {
  it("fails a test on the default timeout that took more than 2500 ms, naming its file, time and timeout", () => {
    expect(slowTestCheck([record("x", [1, 5000]), record("update > at the cap", [2600.4, 5000])])).toEqual({
      code: 1,
      report: [
        "slow-tests: 1 of 2 tests took more than half of its timeout; make it faster, or give it a timeout of its own if it is slow on purpose (#366):",
        "test/tools/a.test.ts > update > at the cap: 2600 ms, over half of its 5000 ms timeout",
      ].join("\n"),
    });
  });

  it("lists every slow test in the report's order", () => {
    const { code, report } = slowTestCheck([
      record("b", [4962, 5000], "test/b.test.ts"),
      record("ok", [10, 5000]),
      record("a", [10_001, 20_000], "test/a.test.ts"),
    ]);
    expect([code, ...report.split("\n").slice(1)]).toEqual([
      1,
      "test/b.test.ts > b: 4962 ms, over half of its 5000 ms timeout",
      "test/a.test.ts > a: 10001 ms, over half of its 20000 ms timeout",
    ]);
  });

  it.each([
    ["its own 20 s timeout and 6000 ms", record("gh does not answer", [6000, 20_000])],
    ["exactly half of its timeout", record("at half", [2500, 5000])],
    ["a time that rounds to half of its timeout", record("at half", [2500.4, 5000])],
  ])("passes a test with %s", (_label, test) => {
    expect(slowTestCheck([test]).code).toBe(0);
  });

  it("passes with one line naming how many tests it checked and the one nearest its limit", () => {
    const tests = [
      record("serves a auto client", [3187, 30_000], "test/e2e/stdio.test.ts"),
      record("converts", [1200.6, 5000], "test/adapters/pdf.test.ts"),
      record("fast", [3, 5000]),
    ];
    expect(slowTestCheck(tests)).toEqual({
      code: 0,
      report:
        "slow-tests: 3 tests checked, each within half of its timeout; nearest its limit: test/adapters/pdf.test.ts > converts: 1201 ms of its 5000 ms timeout",
    });
  });

  it("refuses a report with no test in it: a check that checked nothing is no pass", () => {
    expect(slowTestCheck([])).toEqual({
      code: 2,
      report:
        "slow-tests: the report holds no finished test; did the test step run with --reporter=./scripts/test-durations-reporter.mjs?",
    });
  });
});

/** A finished test as Vitest's Reporter API hands it over: state, effective timeout and duration. */
function testCase(fullName: string, state: string, [timeout, duration]: [number, number?]) {
  return {
    fullName,
    options: { timeout },
    result: () => ({ state }),
    diagnostic: () => (duration === undefined ? undefined : { duration }),
  };
}

const testModule = (relativeModuleId: string, ...tests: ReturnType<typeof testCase>[]) => ({
  relativeModuleId,
  children: { allTests: () => tests[Symbol.iterator]() },
});

describe("durationRecords (#366)", () => {
  it("records each passed or failed test with its file, full name, duration and effective timeout", () => {
    const modules = [
      testModule("test/a.test.ts", testCase("suite > passes", "passed", [7000, 12.5])),
      testModule("test/b.test.ts", testCase("fails", "failed", [5000, 4100])),
    ];
    expect(durationRecords(modules)).toEqual([
      { file: "test/a.test.ts", name: "suite > passes", durationMs: 12.5, timeoutMs: 7000 },
      { file: "test/b.test.ts", name: "fails", durationMs: 4100, timeoutMs: 5000 },
    ]);
  });

  it("leaves out skipped, todo and unfinished tests: they took no time", () => {
    const modules = [
      testModule(
        "test/a.test.ts",
        testCase("skipped", "skipped", [5000]),
        testCase("pending", "pending", [5000]),
        testCase("ran", "passed", [5000, 1]),
      ),
    ];
    expect(durationRecords(modules).map((test) => test.name)).toEqual(["ran"]);
  });

  it("leaves out a failed test Vitest has no time for, rather than crash the run's report", () => {
    const modules = [testModule("test/a.test.ts", testCase("failed in a hook", "failed", [5000]))];
    expect(durationRecords(modules)).toEqual([]);
  });
});
