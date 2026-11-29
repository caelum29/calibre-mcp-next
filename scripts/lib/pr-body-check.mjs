// GitHub closes an issue on any closing keyword in a PR body (`close #N`), negated or not: PR #208's
// "It does not close #31 yet" closed #31 at merge (#213). This finds such keywords before the merge.

/** Checks a PR body for a closing keyword that closes an issue the body says it does not close. */
export function checkPrBody(_body) {
  throw new Error("not implemented");
}
