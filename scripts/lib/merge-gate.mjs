// The merge-gate workflow's logic (ADR-0048): from a PR's metadata, read through the API and never from its
// code, decide whether GitHub may auto-merge it, then say so in a label and one sticky comment. The policy
// itself is merge-policy.mjs; this adds who may be auto-merged and what the gate does through `gh`. Anything
// the gate cannot read or finish parks the PR: a doubt never leaves auto-merge on.
import { mergePolicy } from "./merge-policy.mjs";

/** The accounts whose PRs may auto-merge: the repo is public, so a stranger's PR never does. */
export const TRUSTED_AUTHORS = ["caelum29"];
/** The label of a PR the gate let through; merge-gate.yml's `ci-after-merge` job reads the same string. */
export const LABEL_MERGE = "gate:auto-merge";
/** The label of a PR the gate parked: Artem merges it. */
export const LABEL_PARK = "gate:park";
/** Starts the gate's one comment per PR, so a rerun edits it instead of adding another. */
export const MARKER = "<!-- merge-gate -->";
/** The login that writes the gate's comments, so a stranger's comment that opens with the marker is never edited. */
const COMMENT_AUTHOR = "github-actions[bot]";
// the files endpoint lists no more than 3000 files, so a PR of that size cannot be read whole
const API_FILE_CAP = 3000;

const LABELS = {
  [LABEL_MERGE]: { color: "0e8a16", description: "The merge gate let GitHub auto-merge this PR (ADR-0048)" },
  [LABEL_PARK]: { color: "d93f0b", description: "The merge gate parked this PR: Artem merges it (ADR-0048)" },
};

/**
 * The PR the gate judges, from the API's JSON for it. What is missing counts against the PR: no `draft: false`
 * is a draft, no head repo is a fork.
 */
export function prFromApi(data) {
  const headRepo = data.head?.repo?.full_name;
  return {
    draft: data.draft !== false,
    base: data.base?.ref ?? "",
    author: data.user?.login ?? "",
    fork: headRepo === undefined || headRepo !== data.base?.repo?.full_name,
    body: data.body ?? "",
    changedFiles: data.changed_files,
  };
}

/** Whether `files` is the PR's whole list: the API cuts it at its cap, and a short list hides what it left out. */
function listIsWhole(changedFiles, files) {
  return Number.isInteger(changedFiles) && changedFiles < API_FILE_CAP && files.length >= changedFiles;
}

/** Reasons the PR is out of the gate's reach whatever its files say, empty when it is in reach. */
function reachProblems({ draft, base, author, fork, changedFiles }, files) {
  const problems = [];
  if (draft) problems.push("the PR is a draft");
  if (base !== "main") problems.push(`the PR's base is ${base}, not main`);
  if (!TRUSTED_AUTHORS.includes(author)) {
    problems.push(`its author ${author} is not one of ${TRUSTED_AUTHORS.join(", ")}`);
  }
  if (fork) problems.push("the PR comes from a fork");
  if (!listIsWhole(changedFiles, files)) {
    problems.push(
      `the file list may be incomplete (${files.length} listed, ${changedFiles} changed, cap ${API_FILE_CAP})`,
    );
  }
  return problems;
}

// a fork's file names and Deviation text reach this comment: a zero-width space after each @ keeps it from pinging anyone
const defanged = (text) => text.replaceAll("@", "@\u200b");
const bulletsOf = (lines) => lines.map((line) => `- ${defanged(line)}`).join("\n");

function commentFor({ merge, reasons, autoDecided }) {
  if (!merge) {
    return `${MARKER}\n**merge-gate: park.** Artem merges this PR himself:\n\n${bulletsOf(reasons)}\n`;
  }
  const decided =
    autoDecided.length === 0
      ? "It has no undecided Deviations."
      : `The policy decided these Deviations as built:\n\n${bulletsOf(autoDecided)}\n\nArtem can overturn any of them after the merge.`;
  return `${MARKER}\n**merge-gate: auto-merge.** Only soft paths changed, so GitHub merges this PR once the required checks pass (ADR-0048). ${decided}\n\nTo stop it: \`gh pr merge --disable-auto\`.\n`;
}

/**
 * What the gate does with a PR: `merge`, the `label` to hold and the `comment` to show.
 * `pr` is what `prFromApi` returns; `files` every changed path, a rename's old name too.
 */
export function gateDecision({ pr, files }) {
  const policy = mergePolicy({ files, body: pr.body ?? "" });
  const reasons = [...reachProblems(pr, files), ...policy.reasons];
  const merge = reasons.length === 0;
  const autoDecided = merge ? policy.autoDecided : [];
  return { merge, label: merge ? LABEL_MERGE : LABEL_PARK, comment: commentFor({ merge, reasons, autoDecided }) };
}

/** The parked decision for a run that could not read the PR: auto-merge goes off, nothing is let through. */
export function failedDecision(reason) {
  const comment = commentFor({ merge: false, reasons: [`the gate could not read the PR: ${reason}`], autoDecided: [] });
  return { merge: false, label: LABEL_PARK, comment };
}

/** Runs one `gh` call and notes a failure with the call's name and first stderr line. */
function step(runGh, failures, args) {
  const done = runGh(args);
  if (done.status !== 0) {
    const reason = done.stderr.trim().split("\n")[0] ?? "";
    failures.push(`gh ${args.slice(0, 2).join(" ")} failed: ${reason}`);
  }
  return done;
}

/** Makes sure both labels exist; `gh label create --force` updates one that does. */
function ensureLabels(runGh, failures) {
  for (const [name, { color, description }] of Object.entries(LABELS)) {
    step(runGh, failures, ["label", "create", name, "--color", color, "--description", description, "--force"]);
  }
}

/** The id of the gate's own comment on the PR, or undefined when there is none yet. */
function stickyCommentId(runGh, failures, { repo, number }) {
  const found = step(runGh, failures, [
    "api",
    "--paginate",
    `repos/${repo}/issues/${number}/comments`,
    "--jq",
    `.[] | select(.user.login == "${COMMENT_AUTHOR}" and (.body | startswith("${MARKER}"))) | .id`,
  ]);
  const ids = found.stdout.trim();
  return ids === "" ? undefined : ids.split("\n")[0];
}

function writeComment(runGh, failures, { repo, number, comment }) {
  const id = stickyCommentId(runGh, failures, { repo, number });
  if (id === undefined) {
    step(runGh, failures, ["api", "-X", "POST", `repos/${repo}/issues/${number}/comments`, "-f", `body=${comment}`]);
  } else {
    step(runGh, failures, ["api", "-X", "PATCH", `repos/${repo}/issues/comments/${id}`, "-f", `body=${comment}`]);
  }
}

/** Turns auto-merge on; GitHub refuses it for a PR already clean (its checks finished), which merges now. */
function enableAutoMerge(runGh, failures, number) {
  const auto = runGh(["pr", "merge", String(number), "--auto", "--squash"]);
  if (auto.status === 0) return;
  if (/clean status/i.test(auto.stderr)) step(runGh, failures, ["pr", "merge", String(number), "--squash"]);
  else failures.push(`gh pr merge failed: ${auto.stderr.trim().split("\n")[0]}`);
}

/** Turns auto-merge off when it is on; a failed lookup tries anyway, since a doubt never leaves it on. */
function disableAutoMerge(runGh, failures, number) {
  const on = runGh(["pr", "view", String(number), "--json", "autoMergeRequest", "--jq", ".autoMergeRequest != null"]);
  if (on.status === 0 && on.stdout.trim() !== "true") return;
  step(runGh, failures, ["pr", "merge", String(number), "--disable-auto"]);
}

/**
 * Carries the decision out through `runGh(args)`, which runs `gh` and returns `{ status, stdout, stderr }`, and
 * returns what failed. A parked PR gets auto-merge off first, since a push that parks a PR leaves a writer's
 * earlier auto-merge on; a PR let through gets it on last, once its label and comment are in place.
 */
export function applyDecision({ repo, number, decision, run: runGh }) {
  const failures = [];
  if (!decision.merge) disableAutoMerge(runGh, failures, number);
  ensureLabels(runGh, failures);
  const staleLabel = decision.label === LABEL_MERGE ? LABEL_PARK : LABEL_MERGE;
  step(runGh, failures, ["pr", "edit", String(number), "--add-label", decision.label, "--remove-label", staleLabel]);
  writeComment(runGh, failures, { repo, number, comment: decision.comment });
  if (decision.merge) enableAutoMerge(runGh, failures, number);
  return failures;
}
