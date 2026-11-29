// `pnpm red` (#167): the pure part. Reads the command line and vitest's JSON reporter output, and
// says whether each named test fails on the base commit, the claim a RED commit makes (ADR-0014).
import { relative } from "node:path";
import { parseArgs } from "node:util";

const NO_FILES = "name at least one test file, or pass --count";

/** Reads `pnpm red`'s arguments: `[--repeat <n>] <files…>` or `--count`. */
export function redArgs(argv) {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: { count: { type: "boolean" }, repeat: { type: "string" } },
    });
  } catch (error) {
    return { mode: "usage", reason: error.message };
  }
  const { values, positionals } = parsed;
  if (values.count) {
    const alone = positionals.length === 0 && values.repeat === undefined;
    return alone ? { mode: "count" } : { mode: "usage", reason: "--count takes no test files and no --repeat" };
  }
  const repeat = values.repeat ?? "1";
  // a run count is a whole number; "2.5" or "1e3" are typos, not counts
  if (!/^[1-9]\d*$/.test(repeat)) {
    return { mode: "usage", reason: `--repeat takes a whole number of runs from 1 up, not ${repeat}` };
  }
  if (positionals.length === 0) return { mode: "usage", reason: NO_FILES };
  return { mode: "files", files: positionals, repeat: Number(repeat) };
}

/** Reads vitest's JSON reporter output; file paths become relative to `root`, the worktree vitest ran in. */
export function vitestRun(json, root) {
  const report = JSON.parse(json);
  const files = Object.fromEntries(
    report.testResults.map(({ name, status }) => [relative(root, name), status === "failed" ? "failed" : "passed"]),
  );
  return {
    files,
    totals: {
      files: report.testResults.length,
      passed: report.numPassedTests,
      failed: report.numFailedTests,
      // a todo is a test nobody wrote yet: it does not run, like a skipped one
      skipped: report.numPendingTests + report.numTodoTests,
    },
  };
}

/** One line per named file and a summary, from one or more runs of them against the base commit. */
export function redReport({ base, files, runs }) {
  const counted = files.map((file) => ({
    file,
    failed: runs.filter((run) => run.files[file] === "failed").length,
    missing: runs.filter((run) => run.files[file] === undefined).length,
  }));
  const lines = counted.map((count) => (runs.length === 1 ? onceLine(count) : repeatLine(count, runs.length)));
  const notRed = counted.filter(({ failed }) => failed < runs.length).length;
  const inAllRuns = runs.length === 1 ? "" : ` in all ${runs.length} runs`;
  const summary =
    notRed === 0
      ? `red: every named file fails on base ${base}${inAllRuns}`
      : `red: ${notRed} of ${files.length} named files did not fail on base ${base}${inAllRuns}`;
  return { code: notRed === 0 ? 0 : 1, lines: [...lines, summary] };
}

function onceLine({ file, failed, missing }) {
  if (failed === 1) return `${file}: fails on base`;
  return missing === 1 ? `${file}: not run on base` : `${file}: passes on base`;
}

function repeatLine({ file, failed, missing }, runs) {
  const notRun = missing === 0 ? "" : `, not run in ${missing}`;
  return `${file}: failed ${failed} of ${runs} runs on base${notRun}`;
}

/** The `--count` line: the base commit and its totals. */
export function countLine(base, { files, passed, failed, skipped }) {
  return `base ${base}: ${files} test files, ${passed} passed, ${failed} failed, ${skipped} skipped`;
}
