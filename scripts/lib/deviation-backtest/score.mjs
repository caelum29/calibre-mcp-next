// The Deviation backtest's scorer (#587 decision 6): every overridden Deviation labelled critical, and
// critical labels on at most 30% of the PRs no hard trigger reaches. A missing verdict fails closed.

/** The share of PRs no hard trigger reaches that critical labels may fall on. */
export const SHARE_BAR = 0.3;

/** The report's data for `prs` and the classifier's `verdicts` per PR number. */
export function score(prs, verdicts) {
  throw new Error(`not implemented: score(${prs.length}, ${verdicts.size})`);
}
