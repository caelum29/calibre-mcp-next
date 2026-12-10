// What guard-git and the merge-ready CI job hold against a merge (#280, #345): no code review on record,
// a file other than Markdown changed after it, or a Deviation Artem has not decided. PR #277 merged a
// `src/` change made after its review, and PR #273 merged eight Deviations with no decision recorded.
import { DECIDED, deviationsOf, mergePolicy } from "./merge-policy.mjs";
import { proseOf, sectionLines } from "./pr-body-check.mjs";

const TEST_PLAN = /^##[ \t]+test plan[ \t]*$/im;
// a line of its own, maybe a bullet or ticked checkbox, with a bold label or backticks; of a range
// `a..b` the end counts, since the review covered everything up to it
const CODE_REVIEW =
  /^[ \t]*(?:[-*+][ \t]+)?(?:\[x\][ \t]+)?(?:\*\*|`)?code review:(?:\*\*)?[ \t]*`?(?:[\da-f]{7,40}\.{2,3})?([\da-f]{7,40})\b/im;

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

/**
 * The Deviations with no decision from Artem, in one reason; a request to merge is not a decision. A PR the
 * merge policy lets through (ADR-0048: soft paths only, few Deviations) has them decided "as built" by the
 * policy, which needs `prFiles`, every file the PR changes.
 */
function deviationProblems(body, prFiles) {
  const undecided = deviationsOf(body).filter(({ text }) => !DECIDED.test(text));
  if (undecided.length === 0) return [];
  if (prFiles !== undefined && mergePolicy({ files: prFiles, body }).allowed) return [];
  const names = undecided.map(({ bullet }) => `"${bullet}"`).join(", ");
  return [
    `\`## Deviations\` has no \`Decided by Artem <YYYY-MM-DD>: …\` line for ${names}: ask Artem for a word on each Deviation and write it into the body first`,
  ];
}

/**
 * Why a PR with `body` must not merge yet, one line per reason, empty when it may. `changedFiles` are the
 * files the branch's own commits changed after the reviewed commit, relative to the repo root; `prFiles`, when
 * known, are all the files the PR changes against its base.
 */
export function mergeProblems(body, changedFiles, prFiles) {
  return [...reviewProblems(body, changedFiles), ...deviationProblems(body, prFiles)];
}

/** What a body that passed mergeProblems was checked on, for a log line: the review and the Deviations. */
export function mergeRecord(body, prFiles) {
  const total = deviationsOf(body).length;
  const auto = prFiles === undefined ? 0 : mergePolicy({ files: prFiles, body }).autoDecided.length;
  const policy = auto === 0 ? "" : ` (${auto} by the merge policy, ADR-0048)`;
  return `review ${reviewedCommit(body)}, ${total} Deviations decided${policy}`;
}
