// The Deviation backtest's run reader (#587): one model's label files as the report reads them, with the
// PRs whose answer was asked again and the PRs left with none, whose items then fail closed.
import { score } from "./score.mjs";

/** One model's run as the report reads it, from the extraction's `prs` and that model's label `files`. */
export function runReport(model, prs, files) {
  const byPr = new Map(files.map((file) => [file.pr, file]));
  // a PR with no item was never sent: there is nothing to label
  const sent = prs.filter(({ items }) => items.length > 0);
  const answered = sent.filter(({ number }) => byPr.get(number)?.verdicts !== undefined);
  const verdicts = new Map(answered.map(({ number }) => [number, byPr.get(number).verdicts]));
  return {
    model,
    score: score(prs, verdicts),
    retried: answered.filter(({ number }) => byPr.get(number).attempts.length > 1).map(({ number }) => number),
    failed: sent.filter(({ number }) => !verdicts.has(number)).map(({ number }) => number),
  };
}
