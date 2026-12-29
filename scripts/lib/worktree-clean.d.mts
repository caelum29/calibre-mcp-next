// Types for worktree-clean.mjs, so the TypeScript tests can import it without allowJs.
import type { LockEntry } from "./worktree-lock.mjs";

/** A merged PR with a worktree's branch name. */
export interface MergedPull {
  number: number;
  /** The shas of its first 100 commits. */
  commits: readonly string[];
  /** It has more commits than `commits` holds. */
  truncated: boolean;
}

/** What git and GitHub say about whether a worktree's work was merged. */
export type MergeEvidence =
  /** HEAD is an ancestor of origin/main. */
  | { by: "main" }
  /** A detached HEAD: the merged PR whose head it is. */
  | { by: "head"; pull: number | undefined }
  /** A branch: its commits that are not on origin/main, and the merged PRs with its name. */
  | { by: "branch"; commits: readonly string[]; pulls: readonly MergedPull[] }
  | { by: "git-failed"; reason: string }
  | { by: "github-failed"; reason: string };

/** What `pnpm worktree:clean` knows about one worktree under .claude/worktrees/. */
export interface WorktreeCopy {
  path: string;
  /** undefined when HEAD is detached. */
  branch: string | undefined;
  head: string;
  /** The command runs in this worktree. */
  current: boolean;
  locked: boolean;
  /** It has modified or untracked files that are not ignored. */
  dirty: boolean;
  /** git's reason when the files or the lock of this worktree could not be read. */
  unreadable?: string | undefined;
  liveSessions: readonly LockEntry[];
  merge: MergeEvidence;
}

export interface CleanVerdict {
  verdict: "remove" | "keep";
  reason: string;
}

/** "remove" when the worktree's commits reached main, else "keep" with why. */
export function mergeVerdict(merge: MergeEvidence): CleanVerdict;

/** Whether `pnpm worktree:clean` may remove the worktree, with the first reason that applies. */
export function cleanVerdict(copy: WorktreeCopy): CleanVerdict;
