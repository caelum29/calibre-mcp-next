// Types for slow-tests.mjs, so the TypeScript tests can import it without allowJs.

/** Where the reporter writes the records and the check reads them, from the directory Vitest runs in. */
export const DURATIONS_FILE: "reports/test-durations.json";

/** One finished test as the reporter writes it: its file, full name, time and effective timeout. */
export interface DurationRecord {
  file: string;
  name: string;
  durationMs: number;
  timeoutMs: number;
}

/** The part of a Vitest `TestCase` the records read. */
export interface FinishedTest {
  fullName: string;
  options: { timeout?: number | undefined };
  result(): { state: string };
  diagnostic(): { duration: number } | undefined;
}

/** The part of a Vitest `TestModule` the records read. */
export interface TestFile {
  relativeModuleId: string;
  children: { allTests(): Iterable<FinishedTest> };
}

/** The exit code (1: a test took more than half of its timeout; 2: no test to check) and the report. */
export interface SlowTestCheck {
  code: 0 | 1 | 2;
  report: string;
}

/** The record of each passed or failed test in `testModules`, in Vitest's order. */
export function durationRecords(testModules: Iterable<TestFile>): DurationRecord[];

/** Fails each test that took more than half of its timeout, naming it; else one summary line. */
export function slowTestCheck(records: readonly DurationRecord[]): SlowTestCheck;

/** The second run of the slow tests' files: the records it wrote, and whether Vitest exited non-zero. */
export interface SecondRun {
  records: readonly DurationRecord[];
  failed: boolean;
}

/** The records of the tests that took more than half of their timeout, in the report's order. */
export function slowRecords(records: readonly DurationRecord[]): DurationRecord[];

/** The verdict on the second run of the slow tests' files. */
export function secondRunCheck(slow: readonly DurationRecord[], secondRun: SecondRun): SlowTestCheck;
