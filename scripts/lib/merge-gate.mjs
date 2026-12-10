// The merge-gate workflow's logic (ADR-0048): from a PR's metadata, read through the API and never from its
// code, decide whether GitHub may auto-merge it, then say so in a label and one sticky comment. The policy
// itself is merge-policy.mjs; this adds who may be auto-merged and what the gate does through `gh`.
import { mergePolicy } from "./merge-policy.mjs";

/** The accounts whose PRs may auto-merge: the repo is public, so a stranger's PR never does. */
export const TRUSTED_AUTHORS = ["caelum29"];
export const LABEL_MERGE = "gate:auto-merge";
export const LABEL_PARK = "gate:park";
/** Starts the gate's one comment per PR, so a rerun edits it instead of adding another. */
export const MARKER = "<!-- merge-gate -->";

const LABELS = {
  [LABEL_MERGE]: { color: "0e8a16", description: "The merge gate let GitHub auto-merge this PR (ADR-0048)" },
  [LABEL_PARK]: { color: "d93f0b", description: "The merge gate parked this PR: Artem merges it (ADR-0048)" },
};

/** Reasons the PR is out of the gate's reach whatever its files say, empty when it is in reach. */
function reachProblems({ draft, base, author, fork }) {
  const problems = [];
  if (draft) problems.push("the PR is a draft");
  if (base !== "main") problems.push(`the PR's base is ${base}, not main`);
  if (!TRUSTED_AUTHORS.includes(author)) {
    problems.push(`its author ${author} is not one of ${TRUSTED_AUTHORS.join(", ")}`);
  }
  if (fork) problems.push("the PR comes from a fork");
  return problems;
}

function commentFor({ merge, reasons, autoDecided }) {
  if (!merge) {
    const list = reasons.map((reason) => `- ${reason}`).join("\n");
    return `${MARKER}\n**merge-gate: park.** Artem merges this PR himself:\n\n${list}\n`;
  }
  const decided =
    autoDecided.length === 0
      ? "It has no undecided Deviations."
      : `The policy decided these Deviations as built:\n\n${autoDecided.map((bullet) => `- ${bullet}`).join("\n")}\n\nArtem can overturn any of them after the merge.`;
  return `${MARKER}\n**merge-gate: auto-merge.** Only soft paths changed, so GitHub merges this PR once the required checks pass (ADR-0048). ${decided}\n\nTo stop it: \`gh pr merge --disable-auto\`.\n`;
}

/**
 * What the gate does with a PR: `merge`, the `label` to hold and the `comment` to show.
 * `pr` is `{ draft, base, author, fork, body }`; `files` every changed path, a rename's old name too.
 */
export function gateDecision({ pr, files }) {
  const policy = mergePolicy({ files, body: pr.body ?? "" });
  const reasons = [...reachProblems(pr), ...policy.reasons];
  const merge = reasons.length === 0;
  const autoDecided = merge ? policy.autoDecided : [];
  return { merge, label: merge ? LABEL_MERGE : LABEL_PARK, comment: commentFor({ merge, reasons, autoDecided }) };
}

/** Makes sure both labels exist; `gh label create --force` updates one that does. */
function ensureLabels(run) {
  for (const [name, { color, description }] of Object.entries(LABELS)) {
    run(["label", "create", name, "--color", color, "--description", description, "--force"]);
  }
}

/** The id of the gate's own comment on the PR, or undefined when there is none yet. */
function stickyCommentId(run, repo, number) {
  const ids = run([
    "api",
    "--paginate",
    `repos/${repo}/issues/${number}/comments`,
    "--jq",
    `.[] | select(.body | startswith("${MARKER}")) | .id`,
  ]).stdout.trim();
  return ids === "" ? undefined : ids.split("\n")[0];
}

function writeComment(run, { repo, number, comment }) {
  const id = stickyCommentId(run, repo, number);
  if (id === undefined) run(["api", "-X", "POST", `repos/${repo}/issues/${number}/comments`, "-f", `body=${comment}`]);
  else run(["api", "-X", "PATCH", `repos/${repo}/issues/comments/${id}`, "-f", `body=${comment}`]);
}

/** Turns auto-merge on; GitHub refuses it for a PR already clean (its checks finished), which merges now. */
function enableAutoMerge(run, number) {
  const auto = run(["pr", "merge", String(number), "--auto", "--squash"]);
  if (auto.status !== 0 && /clean status/i.test(auto.stderr)) run(["pr", "merge", String(number), "--squash"]);
}

/**
 * Carries the decision out through `run(args)`, which runs `gh` and returns `{ status, stdout, stderr }`:
 * the labels, the one comment, then auto-merge on for a PR let through and off for a parked one, since a
 * push that parks a PR leaves a writer's earlier auto-merge on.
 */
export function applyDecision({ repo, number, decision, run }) {
  ensureLabels(run);
  const other = decision.label === LABEL_MERGE ? LABEL_PARK : LABEL_MERGE;
  run(["pr", "edit", String(number), "--add-label", decision.label, "--remove-label", other]);
  writeComment(run, { repo, number, comment: decision.comment });
  if (decision.merge) enableAutoMerge(run, number);
  else run(["pr", "merge", String(number), "--disable-auto"]);
}
