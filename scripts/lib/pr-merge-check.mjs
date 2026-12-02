// What guard-git and the merge-ready CI job hold against a merge (#280, #345): no code review on record,
// a file other than Markdown changed after it, or a Deviation Artem has not decided. PR #277 merged a
// `src/` change made after its review, and PR #273 merged eight Deviations with no decision recorded.
import { DEVIATIONS, listItems, NONE, proseOf, sectionLines } from "./pr-body-check.mjs";

const TEST_PLAN = /^##[ \t]+test plan[ \t]*$/im;
// a line of its own, maybe a bullet or ticked checkbox, with a bold label or backticks; of a range
// `a..b` the end counts, since the review covered everything up to it
const CODE_REVIEW =
  /^[ \t]*(?:[-*+][ \t]+)?(?:\[x\][ \t]+)?(?:\*\*|`)?code review:(?:\*\*)?[ \t]*`?(?:[\da-f]{7,40}\.{2,3})?([\da-f]{7,40})\b/im;
/** A line where Artem says `verb`, with a date and a word after it: a bare "Decided by Artem" records nothing. */
export const artemsWord = (verb) => new RegExp(String.raw`\b${verb} by Artem \d{4}-\d{2}-\d{2}:[ \t*]*[^\s*]`);
const DECISION = artemsWord("Decided");

/** The commit the `Code review: <sha>` line under `## Test plan` names, or undefined without one. */
export function reviewedCommit(body) {
  return CODE_REVIEW.exec(sectionLines(proseOf(body), TEST_PLAN).join("\n"))?.[1];
}

// PRs #336, #340 and #341 changed CI, the guard-git hook and a scorer rule after their reviews: a list of
// folders kept missing the next gate, so only Markdown is left out (#345)
const MARKDOWN = /\.md$/;

/** What the code review lacks: its line, or a review of the first file other than Markdown changed after it. */
function reviewProblems(body, changedFiles) {
  const sha = reviewedCommit(body);
  if (sha === undefined) {
    return ["no code review recorded: run the code-review skill and add `Code review: <sha>` to `## Test plan`"];
  }
  const changed = changedFiles.find((file) => !MARKDOWN.test(file));
  if (changed === undefined) return [];
  return [
    `${changed} changed after the code review at ${sha}: run the code-review skill on ${sha}..HEAD and update the \`Code review:\` line`,
  ];
}

/** The Deviations the body lists; a `none` bullet is none. */
const deviationsOf = (body) =>
  listItems(sectionLines(proseOf(body), DEVIATIONS)).filter(({ text }) => !NONE.test(text.trim()));

/** The Deviations with no decision from Artem, in one reason; a request to merge is not a decision. */
function deviationProblems(body) {
  const undecided = deviationsOf(body).filter(({ text }) => !DECISION.test(text));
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

/** What a body that passed mergeProblems was checked on, for a log line: the review and the Deviations. */
export function mergeRecord(body) {
  return `review ${reviewedCommit(body)}, ${deviationsOf(body).length} Deviations decided`;
}
