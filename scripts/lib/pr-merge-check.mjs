// What guard-git and the merge-ready CI job hold against a merge (#280, #345, #724, #759): no code review on
// record, a file other than Markdown changed after it, a Deviation Artem has not decided, a Frozen-test
// exception they have not approved yet, or no hand check of an `app-check` issue. PR #277 merged a `src/` change made after its review, PR #273 merged eight Deviations
// with no decision recorded, and PRs #752 and #753 merged without the Code tab check their tickets name.
import {
  DEVIATIONS,
  NONE,
  maskCode,
  pendingExceptions,
  proseOf,
  removeComments,
  sectionLines,
  sectionListItems,
  signedByArtem,
} from "./pr-body-check.mjs";

const TEST_PLAN = /^##[ \t]+test plan[ \t]*$/im;
// a line of its own, maybe a bullet or ticked checkbox, with a bold label or backticks; of a range
// `a..b` the end counts, since the review covered everything up to it
const CODE_REVIEW =
  /^[ \t]*(?:[-*+][ \t]+)?(?:\[x\][ \t]+)?(?:\*\*|`)?code review:(?:\*\*)?[ \t]*`?(?:[\da-f]{7,40}\.{2,3})?([\da-f]{7,40})\b/im;
const DECISION = signedByArtem("Decided");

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
  sectionListItems(proseOf(body), DEVIATIONS).filter(({ text }) => !NONE.test(text.trim()));

/** The Deviations with no decision from Artem, in one reason; a request to merge is not a decision. */
function deviationProblems(body) {
  const undecided = deviationsOf(body).filter(({ unquoted }) => !DECISION.test(unquoted));
  if (undecided.length === 0) return [];
  const names = undecided.map(({ bullet }) => `"${bullet}"`).join(", ");
  return [
    `\`## Deviations\` has no \`Decided by Artem <YYYY-MM-DD>: …\` line for ${names}: ask Artem for a word on each Deviation and write it into the body first`,
  ];
}

/** The Frozen-test items Artem has not approved yet, in one reason: they let the PR open, not merge. */
function pendingProblems(body) {
  const pending = pendingExceptions(proseOf(body));
  if (pending.length === 0) return [];
  return [
    `\`## Frozen-test exception\` is still pending Artem's approval for ${pending.join(", ")}: ask Artem for \`frozen ok <1-4>\` and write \`Approved by Artem <YYYY-MM-DD>: kind <N> …\` in place of the \`Pending Artem:\` line`,
  ];
}

// a line of its own, maybe a bullet; `done` says what Artem saw, `skipped` why and which issue owes it
const HAND_CHECK = /^ {0,3}(?:[-*+][ \t]+)?Hand check by Artem \d{4}-\d{2}-\d{2}:[ \t]*(.*)$/gm;
const OUTCOME = /^(?:done,[ \t]*\S|skipped,[ \t]*[^ \t;].*;[ \t]*owed in #\d+)/;
// GitHub hides all below a comment that opens a line and is never closed
const UNCLOSED_COMMENT = /^ {0,3}<!--[\s\S]*/m;
const HAND_CHECK_FORMS =
  "`Hand check by Artem <YYYY-MM-DD>: done, <what Artem saw, in his words>` or `Hand check by Artem <YYYY-MM-DD>: skipped, <reason>; owed in #<N>`";

/**
 * What a `body` that closes the `app-check` issues `numbers` lacks: Artem's hand check, in every line that
 * starts as one. A line in code or in an HTML comment is not one.
 */
export function handCheckProblems(body, numbers) {
  if (numbers.length === 0) return [];
  const text = maskCode(removeComments(body.replaceAll("\r\n", "\n"))).replace(UNCLOSED_COMMENT, "");
  const lines = [...text.matchAll(HAND_CHECK)];
  if (lines.length > 0 && lines.every(([, outcome]) => OUTCOME.test(outcome))) return [];
  const closed = numbers.map((number) => `#${number}`).join(", ");
  return [
    `this body closes ${closed}, labelled \`app-check\`, and records no hand check: write one line, on its own, from a message of Artem's: ${HAND_CHECK_FORMS}`,
  ];
}

/**
 * Why a PR with `body` must not merge yet, one line per reason, empty when it may. `changedFiles` are the
 * files the branch's own commits changed after the reviewed commit, relative to the repo root.
 */
export function mergeProblems(body, changedFiles) {
  return [...reviewProblems(body, changedFiles), ...deviationProblems(body), ...pendingProblems(body)];
}

/** What a body that passed mergeProblems was checked on, for a log line: the review and the Deviations. */
export function mergeRecord(body) {
  return `review ${reviewedCommit(body)}, ${deviationsOf(body).length} Deviations decided`;
}
