// `pnpm mutate` prints its final survivor list once and writes it to a file (#253, retro 13): with a
// Timeout re-run it printed the list twice, and a `| tail` cut off the heading of the final one.
import { describe, expect, it } from "vitest";
import type { Survivor } from "../../scripts/lib/changed-lines.mjs";
import { SURVIVORS_FILE, recheckLine, survivorReport } from "../../scripts/lib/survivor-report.mjs";

const survived: Survivor = {
  file: "src/app/a.ts",
  line: 3,
  column: 5,
  status: "Survived",
  mutator: "ConditionalExpression",
  replacement: "false",
};
const timedOut: Survivor = {
  file: "src/app/b.ts",
  line: 11,
  column: 7,
  status: "Timeout",
  mutator: "BlockStatement",
  replacement: "{}",
};
const noCoverage: Survivor = { file: "scripts/lib/c.mjs", line: 2, column: 1, status: "NoCoverage", mutator: "Regex" };

const LAST_LINE = "mutate: survivor list in reports/mutation/survivors.txt\n";

describe("survivorReport", () => {
  it("writes the list to reports/mutation/survivors.txt", () => {
    expect(SURVIVORS_FILE).toBe("reports/mutation/survivors.txt");
  });

  it("prints the list once without a re-run, and ends naming the file", () => {
    const file =
      "mutate: 2 survivor(s) on changed lines\n" +
      "  src/app/a.ts:3:5 Survived ConditionalExpression → false\n" +
      "  scripts/lib/c.mjs:2:1 NoCoverage Regex → \n";
    expect(survivorReport([survived, noCoverage], "none")).toEqual({ stdout: `\n${file}${LAST_LINE}`, file });
  });

  it("prints the re-checked list under the heading that says it comes after the Timeout re-run", () => {
    const file =
      "mutate: 2 survivor(s) on changed lines, after the Timeout re-run\n" +
      "  src/app/a.ts:3:5 Survived ConditionalExpression → false\n" +
      "  src/app/b.ts:11:7 Timeout BlockStatement → {}\n";
    expect(survivorReport([survived, timedOut], "done")).toEqual({ stdout: `\n${file}${LAST_LINE}`, file });
  });

  it("after a failed re-run, prints the first list with its Timeout mutants unverified, then says it failed", () => {
    const file =
      "mutate: 2 survivor(s) on changed lines\n" +
      "  src/app/a.ts:3:5 Survived ConditionalExpression → false\n" +
      "  src/app/b.ts:11:7 Timeout (unverified) BlockStatement → {}\n";
    const failed = "mutate: the re-run failed; the Timeout mutants above stay unverified.\n";
    expect(survivorReport([survived, timedOut], "failed")).toEqual({
      stdout: `\n${file}${failed}${LAST_LINE}`,
      file,
    });
  });

  it("with zero survivors still writes the heading, and still ends naming the file", () => {
    const file = "mutate: 0 survivor(s) on changed lines\n";
    expect(survivorReport([], "none")).toEqual({ stdout: `\n${file}${LAST_LINE}`, file });
  });
});

describe("recheckLine", () => {
  it("shrinks the first run's list to one line that counts its survivors and Timeout mutants", () => {
    expect(recheckLine([survived, timedOut, timedOut], ["src/app/b.ts:11-11", "src/app/b.ts:20-22"], 60)).toBe(
      "\nmutate: 3 survivor(s), 2 with a Timeout: re-running 2 line(s) at a 60 s timeout\n",
    );
  });
});
