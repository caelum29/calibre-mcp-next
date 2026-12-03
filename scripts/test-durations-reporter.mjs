// A Vitest reporter the CI test step adds next to the default one (#366): it writes each finished
// test's time and effective timeout to reports/test-durations.json for `scripts/slow-tests.mjs`.
// Vitest's JSON and JUnit reporters carry no timeout, hence this one.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { DURATIONS_FILE, durationRecords } from "./lib/slow-tests.mjs";

/** Writes the duration records when the run ends, relative to the directory Vitest runs in. */
export default class TestDurationsReporter {
  onTestRunEnd(testModules) {
    mkdirSync(dirname(DURATIONS_FILE), { recursive: true });
    writeFileSync(DURATIONS_FILE, `${JSON.stringify(durationRecords(testModules), null, 2)}\n`);
  }
}
