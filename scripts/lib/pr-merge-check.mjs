// What guard-git holds against a merge: no code review on record, `src/` changed after it, or a
// Deviation Artem has not decided (#280).

/** The commit the `Code review: <sha>` line under `## Test plan` names, or undefined without one. */
export function reviewedCommit(_body) {
  throw new Error("not implemented");
}

/** Why a PR must not merge yet, from its body and the files its branch changed after the review. */
export function mergeProblems(_body, _changedFiles) {
  throw new Error("not implemented");
}
