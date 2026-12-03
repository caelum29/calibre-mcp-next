// The keep rules of `pnpm worktree:clean` (#347), over plain data: scripts/worktree-clean.mjs reads git,
// GitHub and the worktree locks. Only a worktree nobody works in, whose commits reached main, may go.

/** Whether `pnpm worktree:clean` may remove the worktree, with the first reason that applies. */
export function cleanVerdict() {
  throw new Error("not implemented");
}
