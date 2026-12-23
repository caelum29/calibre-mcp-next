// The `test (24)` CI job's slow-test step (#366): reads reports/test-durations.json, which the test
// step's durations reporter wrote, and finds each test that took more than half of its timeout. It
// runs their files once more and fails only when one is slow again or a test fails (#805).
// CI only: on a loaded Mac a fixed share of the timeout would fail at random.
import { spawnSync } from "node:child_process";
import { readFileSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { DURATIONS_FILE, secondRunCheck, slowRecords, slowTestCheck } from "./lib/slow-tests.mjs";

const VITEST = fileURLToPath(new URL("../node_modules/vitest/vitest.mjs", import.meta.url));
const REPORTER = fileURLToPath(new URL("./test-durations-reporter.mjs", import.meta.url));
// the first run's coverage, so the tests are measured the same way; a few files cannot meet thresholds
const COVERAGE = [
  "--coverage.enabled",
  ...["statements", "branches", "functions", "lines"].map((kind) => `--coverage.thresholds.${kind}=0`),
];

function readRecords(hint) {
  try {
    return JSON.parse(readFileSync(DURATIONS_FILE, "utf8"));
  } catch (error) {
    process.stderr.write(`slow-tests: cannot read ${DURATIONS_FILE} (${error.message}); ${hint}\n`);
    return undefined;
  }
}

/** Prints the check's report and returns its exit code. */
function printVerdict({ code, report }) {
  // no report to check is not a check result: it goes to stderr, like a missing file
  (code === 2 ? process.stderr : process.stdout).write(`${report}\n`);
  return code;
}

/** Runs the files of the `slow` tests once more and returns the step's exit code. */
function rerunSlowFiles(slow) {
  // the first run's report must not pass for the second's
  rmSync(DURATIONS_FILE, { force: true });
  const files = [...new Set(slow.map((test) => test.file))];
  const args = [VITEST, "run", ...files, ...COVERAGE, "--reporter=default", `--reporter=${REPORTER}`];
  const run = spawnSync(process.execPath, args, { stdio: "inherit" });
  const records = readRecords("the second run wrote no report");
  return records === undefined ? 2 : printVerdict(secondRunCheck(slow, { records, failed: run.status !== 0 }));
}

function check() {
  const records = readRecords("run the tests with --reporter=./scripts/test-durations-reporter.mjs first");
  if (records === undefined) return 2;
  const code = printVerdict(slowTestCheck(records));
  const slow = slowRecords(records);
  return slow.length === 0 ? code : rerunSlowFiles(slow);
}

process.exitCode = check();
