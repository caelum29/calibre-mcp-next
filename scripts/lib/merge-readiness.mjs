// Whether a PR may merge (#280, #345), for guard-git and the merge-ready CI job alike: mergeProblems on
// the files the branch changed after its code review, read from git, and the hand check of the `app-check`
// issues it closes, read through `gh` (#759), as are the labels a decision by delegation needs and the brake
// on delegated tickets (ADR-0068, #1010), and the golden run of a PR that changes Figures code (#964). A commit git cannot find is a problem, since the review then
// cannot be checked; an issue `gh` cannot read is reported apart, since the hook lets such a merge through
// unless the body holds a delegation line.
import { spawnSync } from "node:child_process";
import { hasLabel, isDelegated } from "./delegation.mjs";
import { goldenRunProblems } from "./figures-golden-check.mjs";
import { gh } from "./gh-json.mjs";
import { closedIssues, repositoryName } from "./old-code-lookup.mjs";
import { handCheckProblems, holdsDelegationLine, mergeProblems, reviewedCommit } from "./pr-merge-check.mjs";

// its acceptance criteria name a check only Artem can make in a running app
const APP_CHECK = "app-check";
// stands on an issue, open or closed, while no delegated PR may merge; it comes off only on Artem's word
const BRAKE = "delegation-stopped";

// a fetch over a slow line needs more than the 5 s `gh` gets
const GIT_TIMEOUT_MS = 20_000;

function git(cwd, ...args) {
  return spawnSync("git", args, { cwd, encoding: "utf8", timeout: GIT_TIMEOUT_MS });
}

/** Whether `sha` names a commit here, after a fetch of it when it did not. */
function hasCommit(sha, cwd) {
  const here = () => git(cwd, "cat-file", "-e", `${sha}^{commit}`).status === 0;
  if (here()) return true;
  git(cwd, "fetch", "-q", "origin", sha);
  return here();
}

/**
 * The files the branch's own commits changed after `reviewed` up to `head`, or `{ problem }`, with
 * `gitFailed` when the fault is not the body's. A merge of `base` brings other PRs' commits, which the
 * branch's review never covered, so they do not count.
 */
function changedAfter(reviewed, { head, base, cwd }) {
  // the head first: its fetch brings the reviewed commit, which an abbreviated sha cannot fetch
  if (!hasCommit(head, cwd)) {
    return { problem: `the PR's head ${head} was not found here, even after a fetch`, gitFailed: true };
  }
  if (!hasCommit(reviewed, cwd)) {
    return {
      problem: `the reviewed commit ${reviewed} was not found here, even after a fetch: run the code-review skill again and update the \`Code review:\` line`,
    };
  }
  const own = [head, `^${reviewed}`, `^${base}`];
  const log = git(cwd, "log", "--no-merges", "--no-renames", "--format=", "--name-only", "-z", ...own, "--");
  if (log.status !== 0) {
    return { problem: `git could not list the commits after the review: ${log.stderr.trim()}`, gitFailed: true };
  }
  return { files: log.stdout.split("\0").filter((file) => file !== "") };
}

/**
 * What the brake on delegated tickets holds against a PR that closes the issues `closed`. Only a PR that
 * closes a `delegated` issue or holds a delegation line makes the lookup, and a failed one refuses it.
 */
function brakeProblems(body, { issues }, cwd) {
  if (!issues.some(isDelegated) && !holdsDelegationLine(body)) return [];
  const query = ["--label", BRAKE, "--state", "all", "--limit", "1", "--json", "number"];
  const found = gh(["issue", "list", "--repo", repositoryName(), ...query], cwd);
  if ("failed" in found) return [`the brake on delegated tickets could not be read (ADR-0068): ${found.failed}`];
  return found.value.map(
    ({ number }) =>
      `the brake on delegated tickets is on (ADR-0068): #${number} has the label \`${BRAKE}\`, so no delegated PR merges until Artem says to go on`,
  );
}

/** What the body lacks of the Figures golden run, read from every file the PR changes, reviewed or not. */
function goldenReadiness(body, { head, base, cwd }) {
  const diff = git(cwd, "diff", "--name-only", "--no-renames", "-z", `${base}...${head}`, "--");
  if (diff.status !== 0) {
    return { problems: [`git could not list the files the PR changes: ${diff.stderr.trim()}`], gitFailed: true };
  }
  return { problems: goldenRunProblems(body, diff.stdout.split("\0")), gitFailed: false };
}

/** mergeProblems of `body` on what git says the branch changed after its review, and the Figures golden run. */
function reviewReadiness({ body, head, base, cwd, refresh }, closed) {
  const reviewed = reviewedCommit(body);
  if (reviewed === undefined) return { problems: mergeProblems(body, [], closed), gitFailed: false };
  if (refresh !== undefined) git(cwd, "fetch", "-q", "origin", refresh);
  const { files = [], problem, gitFailed = false } = changedAfter(reviewed, { head, base, cwd });
  const problems = [...(problem === undefined ? [] : [problem]), ...mergeProblems(body, files, closed)];
  // the same failure would only be said twice
  if (gitFailed) return { problems, gitFailed };
  const golden = goldenReadiness(body, { head, base, cwd });
  return { problems: [...problems, ...golden.problems], gitFailed: golden.gitFailed };
}

/**
 * Why the PR with `body` and `head` must not merge into `base` yet, empty when it may; whether git failed
 * rather than the PR; and `unread` when a closed issue could not be read, so the hand check was not made.
 * `refresh` names a branch of origin to fetch first, when `base` is its remote-tracking ref: a stale one
 * would count what the PR merged from it on the server.
 */
export function mergeReadiness(input) {
  const { body, cwd } = input;
  const closed = closedIssues(body, cwd);
  const { problems, gitFailed } = reviewReadiness(input, closed);
  const appChecks = closed.issues.filter((issue) => hasLabel(issue, APP_CHECK));
  const handChecks = handCheckProblems(
    body,
    appChecks.map(({ number }) => number),
  );
  return {
    problems: [...problems, ...handChecks, ...brakeProblems(body, closed, cwd)],
    gitFailed,
    unread: closed.failed && `the hand check was not checked: ${closed.failed}`,
  };
}
