// The worktree lock shared by the session-start and Stop hooks (#264): which sessions hold a worktree.

/** The lock with dead and malformed entries dropped and `me` added or refreshed, and who else holds it. */
export function lockVerdict(text, me, isAlive) {
  throw new Error(`not implemented: lockVerdict for ${me.id}`);
}
