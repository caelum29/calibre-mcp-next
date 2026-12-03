// The `test (24)` CI job's slow-test step (#366): reads reports/test-durations.json, which the test
// step's durations reporter wrote, and fails when a test took more than half of its timeout.
// CI only: on a loaded Mac a fixed share of the timeout would fail at random.
import { readFileSync } from "node:fs";
import { DURATIONS_FILE, slowTestCheck } from "./lib/slow-tests.mjs";

function readRecords() {
  try {
    return JSON.parse(readFileSync(DURATIONS_FILE, "utf8"));
  } catch (error) {
    process.stderr.write(
      `slow-tests: cannot read ${DURATIONS_FILE} (${error.message}); run the tests with --reporter=./scripts/test-durations-reporter.mjs first\n`,
    );
    return undefined;
  }
}

const records = readRecords();
if (records === undefined) {
  process.exitCode = 2;
} else {
  const { code, report } = slowTestCheck(records);
  // no report to check is not a check result: it goes to stderr, like a missing file
  (code === 2 ? process.stderr : process.stdout).write(`${report}\n`);
  process.exitCode = code;
}
