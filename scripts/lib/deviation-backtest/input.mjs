// The Deviation backtest's classifier input (#587): the two sections' items in the form the approved
// rubric reads, plus the PR's diff, whose lockfile and recorded Content Server responses are left out.

/** `diff` with the content of the lockfile and of recorded Content Server responses left out. */
export function filterDiff(diff) {
  throw new Error(`not implemented: filterDiff(${diff.length})`);
}

/** The classifier's user message for one PR, in the form the approved rubric reads. */
export function classifierInput(items, diff) {
  throw new Error(`not implemented: classifierInput(${items.length}, ${diff.length})`);
}
