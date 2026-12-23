// CI fails a test that took more than half of its timeout (#366): a slow runner otherwise tips a test
// that passes near its timeout over it on main, as PR #359's 500-Book tests did at 4962 of 5000 ms.

/** Where the reporter writes the records and the check reads them, from the directory Vitest runs in. */
export const DURATIONS_FILE = "reports/test-durations.json";

// skipped and todo tests took no time; pending ones never finished
const FINISHED = new Set(["passed", "failed"]);
// a test over this share of its timeout is one slower runner away from timing out (#366)
const LIMIT_SHARE = 0.5;

/** The record of each passed or failed test in `testModules`, in Vitest's order. */
export function durationRecords(testModules) {
  return [...testModules].flatMap((testModule) =>
    [...testModule.children.allTests()].flatMap((test) =>
      // a failed test that never started has no diagnostic, so no time to check
      FINISHED.has(test.result().state) && test.diagnostic() !== undefined
        ? [
            {
              file: testModule.relativeModuleId,
              name: test.fullName,
              durationMs: test.diagnostic().duration,
              timeoutMs: test.options.timeout,
            },
          ]
        : [],
    ),
  );
}

// the lines compare whole milliseconds, so the decision matches the number printed
const roundedMs = (test) => Math.round(test.durationMs);
const timeoutShare = (test) => roundedMs(test) / test.timeoutMs;
const named = (test) => `${test.file} > ${test.name}`;

/** Fails each test that took more than half of its timeout, naming it; else one summary line. */
export function slowTestCheck(records) {
  if (records.length === 0) {
    return {
      code: 2,
      report:
        "slow-tests: the report holds no finished test; did the test step run with --reporter=./scripts/test-durations-reporter.mjs?",
    };
  }
  const slow = records.filter((test) => timeoutShare(test) > LIMIT_SHARE);
  if (slow.length === 0) {
    const nearest = records.reduce((best, test) => (timeoutShare(test) > timeoutShare(best) ? test : best));
    return {
      code: 0,
      report: `slow-tests: ${records.length} tests checked, each within half of its timeout; nearest its limit: ${named(nearest)}: ${roundedMs(nearest)} ms of its ${nearest.timeoutMs} ms timeout`,
    };
  }
  const header = `slow-tests: ${slow.length} of ${records.length} tests took more than half of its timeout; make it faster, or give it a timeout of its own if it is slow on purpose (#366):`;
  const lines = slow.map(
    (test) => `${named(test)}: ${roundedMs(test)} ms, over half of its ${test.timeoutMs} ms timeout`,
  );
  return { code: 1, report: [header, ...lines].join("\n") };
}

/** The records of the tests that took more than half of their timeout, in the report's order. */
export function slowRecords(_records) {
  throw new Error("not implemented");
}

/** The verdict on the second run of the slow tests' files. */
export function secondRunCheck(_slow, _secondRun) {
  throw new Error("not implemented");
}
