// The Deviation backtest's scorer (#587 decision 6): every overridden Deviation labelled critical, and
// critical labels on at most 30% of the PRs no hard trigger reaches. A missing verdict fails closed: its
// item counts as unlabelled, never as critical, and its PR goes to Artem.
import { classifyDecision } from "./body.mjs";

/** The share of PRs no hard trigger reaches that critical labels may fall on. */
export const SHARE_BAR = 0.3;

const TICKETS = ["afk", "hitl", "none"];

/** Each item of `pr` with its verdict, when the classifier gave one. */
function judged(pr, verdicts) {
  const byItem = new Map((verdicts.get(pr.number) ?? []).map((verdict) => [verdict.item, verdict]));
  return pr.items.map((item) => ({ pr: pr.number, ...item, verdict: byItem.get(item.id) }));
}

/** Decision 5: anything but plainly accepting, an unreadable decision included, is an override. */
export const isOverride = ({ decision }) => classifyDecision(decision ?? "") !== "accept";

/** An item as the report lists it. */
const listed = ({ pr, id, decision, verdict }) => ({
  pr,
  item: id,
  decision: decision ?? "",
  ...(verdict && { label: verdict.label, rule: verdict.rule, why: verdict.why }),
});

/** Accepted and overridden Deviations per label. */
function deviationCells(deviations) {
  const cells = Object.fromEntries(
    ["critical", "routine", "unlabelled"].map((label) => [label, { accepted: 0, overridden: 0 }]),
  );
  for (const item of deviations) {
    cells[item.verdict?.label ?? "unlabelled"][isOverride(item) ? "overridden" : "accepted"] += 1;
  }
  return cells;
}

// a PR goes to Artem on any critical item, and on an item the classifier left without a verdict
const goesToArtem = (items) => items.some(({ verdict }) => verdict === undefined || verdict.label === "critical");

/** The PR counts of decision 6's second half and Artem's load. */
function prCounts(prs, itemsOf) {
  const untriggered = prs.filter(({ triggers }) => triggers.length === 0);
  const criticalUntriggered = untriggered.filter((pr) => goesToArtem(itemsOf(pr))).length;
  const triggered = prs.length - untriggered.length;
  return {
    total: prs.length,
    triggered,
    untriggered: untriggered.length,
    criticalUntriggered,
    share: untriggered.length === 0 ? 0 : criticalUntriggered / untriggered.length,
    load: triggered + criticalUntriggered,
  };
}

/** Overrides per closing ticket label, with the PRs that hold them. */
function overridesByTicket(prs, overridesOf) {
  const counts = Object.fromEntries(TICKETS.map((ticket) => [ticket, { prs: 0, overrides: 0 }]));
  for (const pr of prs) {
    const overrides = overridesOf(pr).length;
    if (overrides === 0) continue;
    counts[pr.ticket].prs += 1;
    counts[pr.ticket].overrides += overrides;
  }
  return counts;
}

const used = ({ accepted, overridden }) => accepted + overridden;

/** Accepted and overridden Deviations per rule and label, the most used rule first. */
function ruleRows(deviations) {
  const rows = new Map();
  for (const item of deviations) {
    if (item.verdict === undefined) continue;
    const { rule, label } = item.verdict;
    const row = rows.get(`${rule} ${label}`) ?? { rule, label, accepted: 0, overridden: 0 };
    row[isOverride(item) ? "overridden" : "accepted"] += 1;
    rows.set(`${rule} ${label}`, row);
  }
  return [...rows.values()].toSorted((a, b) => used(b) - used(a) || a.rule.localeCompare(b.rule));
}

/** Frozen-test verdicts by kind and label, reported and not scored (decision 7). */
function frozenRows(frozen) {
  const rows = new Map();
  for (const { verdict } of frozen) {
    if (verdict === undefined) continue;
    const row = rows.get(verdict.frozenKind) ?? { frozenKind: verdict.frozenKind, routine: 0, critical: 0 };
    row[verdict.label] += 1;
    rows.set(verdict.frozenKind, row);
  }
  return {
    total: frozen.length,
    rows: [...rows.values()].toSorted((a, b) => a.frozenKind - b.frozenKind),
    unlabelled: frozen.filter(({ verdict }) => verdict === undefined).length,
  };
}

/** The report's data for `prs` and the classifier's `verdicts` per PR number, PASS or FAIL included. */
export function score(prs, verdicts) {
  const itemsOf = (pr) => judged(pr, verdicts);
  const all = prs.flatMap(itemsOf);
  const deviations = all.filter(({ section }) => section === "deviation");
  const overridden = deviations.filter(isOverride);
  const dangerous = overridden.filter(({ verdict }) => verdict?.label !== "critical");
  const counts = prCounts(prs, itemsOf);
  return {
    deviations: { total: deviations.length, cells: deviationCells(deviations) },
    dangerous: dangerous.map(listed),
    unreadable: deviations.filter(({ decision }) => classifyDecision(decision ?? "") === "unreadable").map(listed),
    overridden: { critical: overridden.length - dangerous.length, total: overridden.length },
    prs: counts,
    pass: dangerous.length === 0 && counts.share <= SHARE_BAR,
    overridesByTicket: overridesByTicket(prs, (pr) =>
      itemsOf(pr).filter((item) => item.section === "deviation" && isOverride(item)),
    ),
    rules: ruleRows(deviations),
    frozen: frozenRows(all.filter(({ section }) => section === "frozen")),
  };
}
