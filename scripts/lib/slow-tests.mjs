// CI fails a test that took more than half of its timeout (#366): a slow runner otherwise tips a test
// that passes near its timeout over it on main, as PR #359's 500-Book tests did at 4962 of 5000 ms.
// Its file runs once more first, so a slow runner alone does not fail the step (#805).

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
const overLimit = (test) => `${named(test)}: ${roundedMs(test)} ms, over half of its ${test.timeoutMs} ms timeout`;

/** The records of the tests that took more than half of their timeout, in the report's order. */
export function slowRecords(records) {
  return records.filter((test) => timeoutShare(test) > LIMIT_SHARE);
}

/** Names each test that took more than half of its timeout (code 1); else one summary line. */
export function slowTestCheck(records) {
  if (records.length === 0) {
    return {
      code: 2,
      report:
        "slow-tests: the report holds no finished test; did the test step run with --reporter=./scripts/test-durations-reporter.mjs?",
    };
  }
  const slow = slowRecords(records);
  if (slow.length === 0) {
    const nearest = records.reduce((best, test) => (timeoutShare(test) > timeoutShare(best) ? test : best));
    return {
      code: 0,
      report: `slow-tests: ${records.length} tests checked, each within half of its timeout; nearest its limit: ${named(nearest)}: ${roundedMs(nearest)} ms of its ${nearest.timeoutMs} ms timeout`,
    };
  }
  const header = `slow-tests: ${slow.length} of ${records.length} tests took more than half of its timeout; make it faster, or give it a timeout of its own if it is slow on purpose (#366):`;
  return { code: 1, report: [header, ...slow.map(overLimit)].join("\n") };
}

/**
 * The verdict on the second run of the slow tests' files (#805): a slow runner alone does not slow
 * the same test twice, so only a test slow again, or a run that failed, fails the step.
 */
export function secondRunCheck(slow, { records, failed }) {
  if (records.length === 0 && !failed) {
    return { code: 2, report: "slow-tests: the second run's report holds no finished test" };
  }
  const slowNames = new Set(slow.map(named));
  const ran = new Set(records.map(named));
  const again = slowRecords(records).filter((test) => slowNames.has(named(test)));
  // a test with no second time has not been shown to be within half of its timeout
  const missing = slow.filter((test) => !ran.has(named(test)));
  const report = [
    ...(failed ? ["slow-tests: the second run failed"] : []),
    ...section(
      `${again.length} of ${slow.length} slow tests took more than half of its timeout again on a second run:`,
      again.map(overLimit),
    ),
    ...section(`${missing.length} of ${slow.length} slow tests did not run on the second run:`, missing.map(named)),
  ];
  return report.length === 0
    ? {
        code: 0,
        report: `slow-tests: ${slow.length} tests were slow once and within half of their timeout on a second run`,
      }
    : { code: 1, report: report.join("\n") };
}

// a header and its lines, or nothing when there is no line
const section = (header, lines) => (lines.length === 0 ? [] : [`slow-tests: ${header}`, ...lines]);
