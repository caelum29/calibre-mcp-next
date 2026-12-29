// Types for desktop-build.mjs, so the TypeScript tests can import it without allowJs.
import type { MergeEvidence } from "./worktree-clean.mjs";
import type { LockEntry } from "./worktree-lock.mjs";

/** The ref `pnpm desktop` builds, or the usage line for a command line it refuses. */
export type DesktopRef = { ref: string; afterMerge?: true } | { usage: string };

/** The ref to build from the command line's arguments, or the usage line. */
export function desktopRef(argv: readonly string[]): DesktopRef;

/** The line that refuses a main checkout with uncommitted or untracked files, or undefined. */
export function dirtyRefusal(porcelain: string, main: string): string | undefined;

/** Whether the working tree at `toplevel` is the main checkout of the git dir `commonDir`. */
export function isMainCheckout(toplevel: string, commonDir: string): boolean;

/** The SessionStart line for a session whose working tree is the main checkout itself. */
export const MAIN_CHECKOUT_WARNING: string;

/** The warning for a main checkout `count` commits behind origin/main at `sha`, or undefined. */
export function behindWarning(count: number, sha: string): string | undefined;

/** The warning that names the skills whose `git ls-tree -d` entries differ between the two, or undefined. */
export function skillsWarning(headTree: string, originTree: string): string | undefined;

/** What `pnpm desktop --after-merge` knows about one worktree of this repository. */
export interface OtherWorktree {
  name: string;
  /** undefined when HEAD is detached. */
  branch: string | undefined;
  /** The command runs in this worktree. */
  current: boolean;
  /** git's reason when the files or the lock of this worktree could not be read. */
  unreadable?: string | undefined;
  /** It has modified or untracked files that are not ignored. */
  dirty: boolean;
  liveSessions: readonly LockEntry[];
  /** Read for a worktree with a live session only. */
  merge?: MergeEvidence | undefined;
}

/** The commit the main checkout holds and what says it was merged, or why it cannot be read. */
export type MainCheckoutHead =
  | {
      sha: string;
      evidence:
        /** On origin/main. */
        | { by: "main" }
        /** The PRs that hold the commit. */
        | { by: "pulls"; pulls: readonly { merged_at: string | null }[] }
        | { by: "github-failed"; reason: string };
    }
  | { unreadable: string };

/** The one line of an after-merge build that did not run. */
export function skippedLine(reason: string): string;

/** The line that says why `--after-merge` must not build, or undefined. */
export function skipReason(worktrees: readonly OtherWorktree[], main: MainCheckoutHead): string | undefined;
