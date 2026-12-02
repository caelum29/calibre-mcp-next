// What guard-git holds against a merge (#280): no code review on record, `src/` changed after it, or a
// Deviation Artem has not decided. PR #277 merged a `src/` change made after its review, and PR #273
// merged eight Deviations with no decision recorded.
import { DEVIATIONS, listItems, NONE, proseOf, sectionLines } from "./pr-body-check.mjs";

const TEST_PLAN = /^##[ \t]+test plan[ \t]*$/im;
// a line of its own, maybe a bullet or ticked checkbox, with a bold label or backticks; of a range
// `a..b` the end counts, since the review covered everything up to it
const CODE_REVIEW =
  /^[ \t]*(?:[-*+][ \t]+)?(?:\[x\][ \t]+)?(?:\*\*|`)?code review:(?:\*\*)?[ \t]*`?(?:[\da-f]{7,40}\.{2,3})?([\da-f]{7,40})\b/im;
// a date and a word after it: a bare "Decided by Artem" records no decision
const DECISION = /\bDecided by Artem \d{4}-\d{2}-\d{2}:[ \t*]*[^\s*]/;

/** The commit the `Code review: <sha>` line under `## Test plan` names, or undefined without one. */
export function reviewedCommit(body) {
  return CODE_REVIEW.exec(sectionLines(proseOf(body), TEST_PLAN).join("\n"))?.[1];
}

/** What the code review lacks: its line, or the files changed under `src/` after it. */
function reviewProblems(body, changedFiles) {
  const sha = reviewedCommit(body);
  if (sha === undefined) {
    return ["no code review recorded: run the code-review skill and add `Code review: <sha>` to `## Test plan`"];
  }
  if (!changedFiles.some((file) => file.startsWith("src/"))) return [];
  return [
    `src/ changed after the code review at ${sha}: run the code-review skill on ${sha}..HEAD and update the \`Code review:\` line`,
  ];
}

/** The Deviations with no decision from Artem, in one reason; a request to merge is not a decision. */
function deviationProblems(body) {
  const undecided = listItems(sectionLines(proseOf(body), DEVIATIONS)).filter(
    ({ text }) => !NONE.test(text.trim()) && !DECISION.test(text),
  );
  if (undecided.length === 0) return [];
  const names = undecided.map(({ bullet }) => `"${bullet}"`).join(", ");
  return [
    `\`## Deviations\` has no \`Decided by Artem <YYYY-MM-DD>: …\` line for ${names}: ask Artem for a word on each Deviation and write it into the body first`,
  ];
}

/**
 * Why a PR with `body` must not merge yet, one line per reason, empty when it may. `changedFiles` are the
 * files the branch's own commits changed after the reviewed commit, relative to the repo root.
 */
export function mergeProblems(body, changedFiles) {
  return [...reviewProblems(body, changedFiles), ...deviationProblems(body)];
}
