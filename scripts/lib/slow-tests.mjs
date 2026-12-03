// CI fails a test that took more than half of its timeout (#366): a slow runner otherwise tips a test
// that passes near its timeout over it on main, as PR #359's 500-Book tests did at 4962 of 5000 ms.

/** The record of each passed or failed test in `testModules`, in Vitest's order. */
export function durationRecords(testModules) {
  throw new Error(`not implemented: durationRecords(${String(testModules)})`);
}

/** Fails each test that took more than half of its timeout, naming it; else one summary line. */
export function slowTestCheck(records) {
  throw new Error(`not implemented: slowTestCheck(${String(records)})`);
}
