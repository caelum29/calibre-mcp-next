// The plan of the delegation reviewer's run on past PRs (#1012): which items it is asked about, and the state of
// each PR from before Artem's first decision, since the merged body and diff already hold his choice.
import { classifyDecision, parseDecisions } from "../deviation-backtest/body.mjs";

// read without the parser: a marker quoted in code leaves a PR out too, which costs an item and leaks nothing
const DECISION = /(?:Decided|Approved) by Artem \d{4}-\d{2}-\d{2}/;

const deviationsOf = (body) => parseDecisions(body).filter(({ section }) => section === "deviation");

/** The body and commit of a PR from before Artem's first decision, or why they cannot be rebuilt. */
export function replayState({ versions, commits }) {
  const decided = versions.findIndex(({ body }) => DECISION.test(body));
  const asked = versions.at(decided === -1 ? -1 : decided - 1);
  if (decided === 0 || asked === undefined) return { problem: "every version of the body holds a decision of Artem's" };
  // the body records a decision after the session built it (#766), so a commit between the two may be his answer;
  // one on top of a later commit holds that commit too
  const askedAt = Date.parse(asked.at);
  const later = commits.findIndex(({ at }) => Date.parse(at) > askedAt);
  const commit = later === 0 ? undefined : commits.at(later === -1 ? -1 : later - 1);
  if (commit === undefined) return { problem: "no commit is as old as the body without a decision" };
  return { state: { at: asked.at, body: asked.body, commit: commit.sha } };
}

/** The items of the PR's state that Artem accepted as they were: same Deviations, same text at the merge. */
function acceptedItems({ number, versions }, state) {
  const merged = deviationsOf(versions.at(-1).body);
  const asked = deviationsOf(state.body);
  if (asked.length !== merged.length) return [];
  return merged
    .filter(({ decision }) => decision !== undefined && classifyDecision(decision) === "accept")
    .filter(({ id, text }) => asked.some((item) => item.id === id && item.text === text))
    .map(({ id, text, decision }) => ({ pr: number, item: id, text, decision }));
}

/** The items of `ids` in the PR, split into those its state lists and those left out. */
function namedItems({ number, versions }, ids, { state, problem }) {
  const merged = new Map(deviationsOf(versions.at(-1).body).map(({ id, decision }) => [id, decision]));
  const asked = new Map(state === undefined ? [] : deviationsOf(state.body).map(({ id, text }) => [id, text]));
  const found = ids.filter((id) => asked.has(id));
  return {
    found: found.map((id) => ({ pr: number, item: id, text: asked.get(id), decision: merged.get(id) })),
    leftOut: ids
      .filter((id) => !asked.has(id))
      .map((id) => ({ pr: number, item: id, why: problem ?? "the body he was asked about does not list it" })),
  };
}

/** `count` of `items`, evenly spaced from the first one; all of them when there are fewer. */
const spread = (items, count) =>
  items.length <= count
    ? items
    : Array.from({ length: count }, (_, i) => items[Math.floor((i * items.length) / count)]);

/** The two groups of items, the PR states they are replayed on, and the items left out with the reason. */
export function planReplay(prs, { otherwise, ordinary }) {
  const replayed = prs
    .toSorted((a, b) => a.number - b.number)
    .map((pr) => {
      const rebuilt = replayState(pr);
      return { pr, rebuilt, named: namedItems(pr, otherwise[pr.number] ?? [], rebuilt) };
    });
  const chosen = replayed.flatMap(({ named }) => named.found);
  const accepted = replayed.flatMap(({ pr, rebuilt: { state } }) =>
    state === undefined ? [] : acceptedItems(pr, state),
  );
  const picked = spread(accepted, ordinary);
  const asked = new Set([...chosen, ...picked].map(({ pr }) => pr));
  return {
    otherwise: chosen,
    ordinary: picked,
    states: replayed
      .filter(({ pr }) => asked.has(pr.number))
      .map(({ pr, rebuilt: { state } }) => ({ pr: pr.number, ...state })),
    leftOut: replayed.flatMap(({ named }) => named.leftOut),
  };
}
