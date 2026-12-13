// `pnpm metrics` (#541): SZZ over parsed commits and blame results, and the Deviation counts of PR bodies.

/** The type and scope of a commit subject. */
export function classifySubject(subject) {
  throw new Error(`not implemented: ${subject}`);
}

/** The lines a diff deletes or changes. */
export function changedRanges(diff) {
  throw new Error(`not implemented: ${diff}`);
}

/** The escaped-defect report over `commits` and each fix's blame counts. */
export function analyze({ commits }) {
  throw new Error(`not implemented: ${commits.length}`);
}

/** The Deviations of a PR body. */
export function deviationCount(body) {
  throw new Error(`not implemented: ${body}`);
}
