// Types for worktree-lock.mjs, so the TypeScript tests can import it without allowJs.

/** One session holding the worktree: its id, the pid of its Claude Code process, when it started. */
export interface LockEntry {
  id: string;
  pid: number;
  since: string;
}

/** The lock file's contents: every session that holds the worktree. */
export interface Lock {
  sessions: LockEntry[];
}

/** The next lock contents, and the other live sessions in the worktree. */
export interface LockVerdict {
  lock: Lock;
  others: { id: string; since: string }[];
}

/** The lock with dead and malformed entries dropped and `me` added or refreshed, and who else holds it. */
export function lockVerdict(text: string | undefined, me: LockEntry, isAlive: (pid: number) => boolean): LockVerdict;

/** The sessions in the lock file's text whose process is alive, without malformed entries. */
export function liveSessions(text: string | undefined, isAlive: (pid: number) => boolean): LockEntry[];
