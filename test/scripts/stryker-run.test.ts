// `pnpm mutate` ends with the survivors section on every path, and says which tests broke a dry run
// (#168, retro 7 and 8): agents grep'd the clear-text log for `--mutate` runs and re-ran failed dry runs.
import { describe, expect, it } from "vitest";
import { failedTests, recheckArgs, strykerArgs } from "../../scripts/lib/stryker-run.mjs";

const REPORTING = ["--reporters", "clear-text,progress,json", "--fileLogLevel", "error"];

const BRANCH = {
  "src/app/a.ts": [
    [3, 3],
    [11, 13],
  ],
  "src/app/new.ts": [[1, 4]],
} satisfies Record<string, [number, number][]>;

const branchLines = () => BRANCH;
const untouched = (): never => {
  throw new Error("named files must not read the branch's diff");
};

describe("strykerArgs", () => {
  it("mutates the branch's changed lines with the json reporter, and passes further arguments on", () => {
    expect(strykerArgs(["--concurrency", "2"], branchLines)).toEqual({
      args: ["--mutate", "src/app/a.ts:3-3,src/app/a.ts:11-13,src/app/new.ts:1-4", ...REPORTING, "--concurrency", "2"],
      lines: BRANCH,
    });
  });

  it("has nothing to run when the branch changed no line", () => {
    expect(strykerArgs([], () => ({}))).toBeNull();
  });

  it("keeps named files, adds the json reporter, and covers each whole file", () => {
    expect(strykerArgs(["--mutate", "scripts/lib/x.mjs,scripts/lib/y.mjs"], untouched)).toEqual({
      args: [...REPORTING, "--mutate", "scripts/lib/x.mjs,scripts/lib/y.mjs"],
      lines: {
        "scripts/lib/x.mjs": [[1, Number.POSITIVE_INFINITY]],
        "scripts/lib/y.mjs": [[1, Number.POSITIVE_INFINITY]],
      },
    });
  });

  it("takes the ranges a named file gives, in the -m and --mutate= forms, columns included", () => {
    expect(strykerArgs(["-m", "scripts/lib/x.mjs:3-9,scripts/lib/x.mjs:20:4-22:1"], untouched)?.lines).toEqual({
      "scripts/lib/x.mjs": [
        [3, 9],
        [20, 22],
      ],
    });
    expect(strykerArgs(["--mutate=scripts/lib/x.mjs:5-6"], untouched)).toEqual({
      args: [...REPORTING, "--mutate=scripts/lib/x.mjs:5-6"],
      lines: { "scripts/lib/x.mjs": [[5, 6]] },
    });
  });
});

describe("recheckArgs", () => {
  it("re-runs only the given lines with a long timeout, keeping the other arguments", () => {
    expect(
      recheckArgs(["src/app/a.ts:12-12", "src/app/b.ts:4-4"], ["--mutate", "src/app/a.ts", "--concurrency", "2"]),
    ).toEqual([
      "--concurrency",
      "2",
      "--mutate",
      "src/app/a.ts:12-12,src/app/b.ts:4-4",
      ...REPORTING,
      "--timeoutMS",
      "60000",
    ]);
    expect(recheckArgs(["src/app/a.ts:1-1"], ["-m", "x", "--mutate=y"])).toEqual([
      "--mutate",
      "src/app/a.ts:1-1",
      ...REPORTING,
      "--timeoutMS",
      "60000",
    ]);
  });
});

const FAILED_DRY_RUN = `10:23:01 (4242) INFO DryRunExecutor Starting initial test run (vitest test runner).
10:24:45 (4242) ERROR DryRunExecutor One or more tests failed in the initial test run:
\ttest/e2e/stdio.test.ts > stdio > answers tools/list
\t\tAssertionError: expected 1 to be 2
    at test/e2e/stdio.test.ts:40:5
\ttest/hooks/after-edit.test.ts > after-edit > formats the file
\t\tError: Test timed out in 5000ms.
10:24:45 (4242) ERROR Stryker There were failed tests in the initial test run.
`;

describe("failedTests", () => {
  it("names the tests that failed Stryker's dry run", () => {
    expect(failedTests(FAILED_DRY_RUN)).toEqual([
      "test/e2e/stdio.test.ts > stdio > answers tools/list",
      "test/hooks/after-edit.test.ts > after-edit > formats the file",
    ]);
  });

  it("is empty for a log without a failed dry run", () => {
    expect(failedTests("10:23:01 (4242) ERROR Stryker Unexpected error occurred while running Stryker\n")).toEqual([]);
  });
});

describe("strykerArgs edge cases (#168 mutants)", () => {
  it("names multi-digit columns and keeps a path whose folder looks like a range whole", () => {
    expect(strykerArgs(["-m", "a.mjs:20:14-22:10,odd:1-2/b.mjs"], untouched)?.lines).toEqual({
      "a.mjs": [[20, 22]],
      "odd:1-2/b.mjs": [[1, Number.POSITIVE_INFINITY]],
    });
  });

  it("covers no file for a --mutate without a value, and leaves the refusal to Stryker", () => {
    expect(strykerArgs(["--mutate"], untouched)).toEqual({ args: [...REPORTING, "--mutate"], lines: {} });
  });
});

const record = (message: string) => `10:24:45 (4242) ERROR Stryker ${message}`;

describe("failedTests edge cases (#168 mutants)", () => {
  it("reads only the failed-tests block, not tab-indented lines of other records", () => {
    const log = [
      record("Earlier error"),
      "\tnot a test before",
      record("One or more tests failed in the initial test run:"),
      "\ttest/a.test.ts > a",
      record("There were failed tests in the initial test run."),
      "\tnot a test after",
    ].join("\n");
    expect(failedTests(log)).toEqual(["test/a.test.ts > a"]);
  });

  it("reads a block that ends the log without a newline", () => {
    expect(failedTests(`${record("One or more tests failed in the initial test run:")}\n\tlast test`)).toEqual([
      "last test",
    ]);
  });

  it("reads no name when the log has no failed-tests block", () => {
    expect(failedTests(`${record("Unexpected error occurred while running Stryker")}\n\tat somewhere`)).toEqual([]);
  });

  it("reads no name from tab-indented lines when the log has no failed-tests block at all", () => {
    expect(failedTests(`\tstray line\n${record("Unexpected error occurred while running Stryker")}`)).toEqual([]);
  });
});
