// The keep rules of `pnpm worktree:clean` (#347), over plain data that worktree-read.mjs reads. Only a
// worktree nobody works in, whose commits reached main, may go; `pnpm desktop` judges "reached" here too.

const keep = (reason) => ({ verdict: "keep", reason });
const remove = (reason) => ({ verdict: "remove", reason });

/** Why someone may still need the files in the worktree, or undefined. */
function inUse({ current, locked, unreadable, dirty, liveSessions }) {
  if (current) return "this command runs in it";
  if (locked) return "locked";
  if (unreadable !== undefined) return `could not read it: ${unreadable}`;
  if (dirty) return "modified or untracked files";
  if (liveSessions.length > 0) return `live session (pid ${liveSessions.map(({ pid }) => pid).join(", ")})`;
  return undefined;
}

const numbered = (pulls) => pulls.map(({ number }) => `#${number}`).join(", ");

/** The verdict for a branch, from its commits off origin/main and the merged PRs with its name. */
function branchVerdict({ commits, pulls }) {
  if (pulls.length === 0) return keep("no merged PR for this branch");
  // by commits, not by name alone: a later PR can reuse the branch name, and work can follow the merge
  const whole = pulls.filter(({ truncated }) => !truncated);
  const holder = whole.find((pull) => commits.every((sha) => pull.commits.includes(sha)));
  if (holder !== undefined) return remove(`merged in #${holder.number}`);
  const long = pulls.filter(({ truncated }) => truncated);
  if (long.length > 0) return keep(`merged PR ${numbered(long)} has more than 100 commits, and only 100 are read`);
  return keep(`has a commit that is not in merged PR ${numbered(pulls)}`);
}

/**
 * "remove" when the worktree's commits reached main, else "keep" with why. A squash merge leaves the
 * PR's commits off main, so GitHub says what was merged.
 */
export function mergeVerdict(merge) {
  switch (merge.by) {
    case "main":
      return remove("on origin/main");
    case "head":
      return merge.pull === undefined
        ? keep("HEAD is detached, not on origin/main and not the head of a merged PR")
        : remove(`merged in #${merge.pull}`);
    case "branch":
      return branchVerdict(merge);
    case "git-failed":
      return keep(`could not list its commits: ${merge.reason}`);
    default:
      return keep(`could not ask GitHub: ${merge.reason}`);
  }
}

/** Whether `pnpm worktree:clean` may remove the worktree, with the first reason that applies. */
export function cleanVerdict(copy) {
  const use = inUse(copy);
  return use === undefined ? mergeVerdict(copy.merge) : keep(use);
}
