// What the live shadow's report counts (#599): the window of #590, the labels of the head that stood before
// each PR's first decision, and the backtest's score over the PRs whose every item Artem has decided.
import { parseDecisions } from "../deviation-backtest/body.mjs";
import { isOverride, score } from "../deviation-backtest/score.mjs";
import { hardTriggers } from "../deviation-backtest/triggers.mjs";
import { parseVerdicts } from "../deviation-backtest/verdicts.mjs";

/** The first labelled PR: where the window of #590 starts. */
export const WINDOW_START = "2026-12-11T19:29:00Z";
/** The window closes after this many days, or earlier on enough overridden Deviations. */
export const WINDOW_DAYS = 30;
/** The overridden Deviations that close the window early, and that a pass needs. */
export const OVERRIDES_NEEDED = 20;

const DAY_MS = 24 * 60 * 60 * 1000;

/** The last moment a PR may merge and still count. */
export const WINDOW_DEADLINE = new Date(Date.parse(WINDOW_START) + WINDOW_DAYS * DAY_MS).toISOString();

const finalItems = (pr) => parseDecisions(pr.versions.at(-1).body);
const isDecided = (items) => items.every(({ decision }) => decision !== undefined);
const overridesIn = (items) => items.filter((item) => item.section === "deviation" && isOverride(item)).length;

/**
 * The PRs merged inside the window, oldest first, how many of them still wait for a decision, where the
 * window ends and whether it is complete.
 */
export function windowOf(prs, now) {
  const start = Date.parse(WINDOW_START);
  const deadline = Date.parse(WINDOW_DEADLINE);
  const merged = prs
    .map((pr) => ({ ...pr, at: Date.parse(pr.mergedAt), items: finalItems(pr) }))
    .filter(({ at }) => at >= start && at <= deadline)
    .toSorted((a, b) => a.at - b.at);
  const inside = [];
  let overrides = 0;
  let end = deadline;
  for (const pr of merged) {
    inside.push(pr);
    // an undecided PR counts for nothing: not even how many of its items were overridden
    if (isDecided(pr.items)) overrides += overridesIn(pr.items);
    if (overrides >= OVERRIDES_NEEDED) {
      end = pr.at;
      break;
    }
  }
  const decided = inside.filter(({ items }) => isDecided(items));
  const complete = overrides >= OVERRIDES_NEEDED || now.getTime() >= deadline;
  const day = Math.floor((Math.min(now.getTime(), end) - start) / DAY_MS);
  return { decided, pending: inside.length - decided.length, end, complete, day };
}

/** When the labelling behind `file` began: the CI job stamps `labelledAt` after the model answered. */
function startedAt({ labelledAt, attempts }) {
  const spent = Array.isArray(attempts) ? attempts.reduce((sum, { ms = 0 }) => sum + ms, 0) : 0;
  return Date.parse(labelledAt) - spent;
}

/** When Artem's first Deviation decision entered the body, if one did. */
function firstDecisionAt(versions) {
  const first = versions.find(({ body }) =>
    parseDecisions(body).some(({ section, decision }) => section === "deviation" && decision !== undefined),
  );
  return first === undefined ? Infinity : Date.parse(first.editedAt);
}

const titleOf = ({ text }) => text.split("\n")[0];

/**
 * The labelled head's item that `item` of the final body is, by its first line. A rewritten first line keeps
 * its place only when the section holds as many items and no final item claims the one that stood there.
 */
function labelledAs(item, labelled, final) {
  const inSection = (items) => items.filter(({ section }) => section === item.section);
  const before = inSection(labelled);
  const after = inSection(final);
  // two items may share a first line: the one at the same place wins
  const named = before.filter((other) => titleOf(other) === titleOf(item));
  if (named.length > 0) return named.find(({ id }) => id === item.id) ?? named[0];
  const there = before.length === after.length ? before.find(({ id }) => id === item.id) : undefined;
  const claimed = there !== undefined && after.some((other) => titleOf(other) === titleOf(there));
  return claimed ? undefined : there;
}

/** The file's verdicts under the final body's item ids, or undefined when it holds none that count. */
function verdictsOf(pr, file) {
  if (file === undefined || !Array.isArray(file.verdicts)) return undefined;
  const began = startedAt(file);
  if (began >= firstDecisionAt(pr.versions)) return undefined;
  const seen = pr.versions.findLast(({ editedAt }) => Date.parse(editedAt) <= began) ?? pr.versions[0];
  const labelled = parseDecisions(seen.body);
  const { verdicts } = parseVerdicts(JSON.stringify(file.verdicts), labelled);
  if (verdicts === undefined) return undefined;
  return pr.items.flatMap((item) => {
    const id = labelledAs(item, labelled, pr.items)?.id;
    const verdict = verdicts.find((one) => one.item === id);
    return verdict === undefined ? [] : [{ ...verdict, item: item.id }];
  });
}

/** One model's run over the decided `prs`: the backtest's score, the unlabelled PRs and the Frozen-test kinds. */
export function scoreRun(prs, files) {
  const byPr = new Map(files.map((file) => [file.pr, file]));
  const verdicts = new Map();
  for (const pr of prs) {
    const found = verdictsOf(pr, byPr.get(pr.number));
    if (found !== undefined) verdicts.set(pr.number, found);
  }
  const records = prs.map((pr) => ({
    number: pr.number,
    triggers: hardTriggers(pr.files, pr.versions.at(-1).body),
    // the closing ticket's label is not reported here; the scorer only needs a known one
    ticket: "none",
    items: pr.items,
  }));
  const frozen = prs.flatMap((pr) =>
    pr.items
      .filter(({ section }) => section === "frozen")
      .map(({ id, decision }) => ({
        pr: pr.number,
        item: id,
        classifier: verdicts.get(pr.number)?.find(({ item }) => item === id)?.frozenKind,
        artem: /^kind ([1-4])\b/.exec(decision ?? "")?.[1],
      })),
  );
  return {
    score: score(records, verdicts),
    counted: prs.map(({ number }) => number),
    unlabelled: prs.filter((pr) => pr.items.length > 0 && !verdicts.has(pr.number)).map(({ number }) => number),
    frozen,
  };
}
