// Types for worktree-clean.mjs, so the TypeScript tests can import it without allowJs.
import type { LockEntry } from "./worktree-lock.mjs";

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
  /** HEAD is an ancestor of origin/main. */
  onMain: boolean;
  /** The merged PR whose head is HEAD. */
  mergedPr: number | undefined;
  /** gh's reason when the PR lookup failed. */
  lookupFailed?: string | undefined;
}

export interface CleanVerdict {
  verdict: "remove" | "keep";
  reason: string;
}

/** Whether `pnpm worktree:clean` may remove the worktree, with the first reason that applies. */
export function cleanVerdict(copy: WorktreeCopy): CleanVerdict;
