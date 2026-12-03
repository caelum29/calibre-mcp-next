// The keep rules of `pnpm worktree:clean` (#347), over plain data: scripts/worktree-clean.mjs reads git,
// GitHub and the worktree locks. Only a worktree nobody works in, whose commits reached main, may go.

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

/** Whether `pnpm worktree:clean` may remove the worktree, with the first reason that applies. */
export function cleanVerdict(copy) {
  const use = inUse(copy);
  if (use !== undefined) return keep(use);
  if (copy.onMain) return remove("on origin/main");
  // a squash merge leaves the PR's head off main, so GitHub says which head was merged
  if (copy.mergedPr !== undefined) return remove(`merged in #${copy.mergedPr}`);
  if (copy.lookupFailed !== undefined) return keep(`could not ask GitHub: ${copy.lookupFailed}`);
  return keep("HEAD is not on origin/main and not the head of a merged PR");
}
