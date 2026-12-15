// Where `pnpm tool:eval` starts the server from (#469): this checkout, or with `--server-ref <sha>`
// another commit, checked out in a throwaway worktree, so a baseline runs the old server against
// the current runner and cases.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** A checkout of one commit, and a way to remove it. */
export interface Checkout {
  root: string;
  remove(): void;
}

/** Checks out `ref` of the repository at `repoRoot`. */
export type CheckoutAt = (repoRoot: string, ref: string) => Checkout;

/** Where the server comes from. */
export interface ServerSource {
  repoRoot: string;
  /** The commit to run the server from; this checkout when unset. */
  serverRef?: string | undefined;
  /** How a commit is checked out: a git worktree unless a test gives another. */
  checkout?: CheckoutAt | undefined;
}

/**
 * `ref` in a detached worktree under the temp folder, on this checkout's node_modules, as `pnpm red`
 * builds its base; `remove` takes it away with its worktree entry.
 */
export const worktreeAt: CheckoutAt = (repoRoot, ref) => {
  const temp = realpathSync(mkdtempSync(join(tmpdir(), "tool-eval-server-")));
  const root = join(temp, "server");
  const remove = () => {
    // the link goes first, so removing the tree cannot reach into this checkout's node_modules
    rmSync(join(root, "node_modules"), { force: true });
    spawnSync("git", ["worktree", "remove", "--force", root], { cwd: repoRoot, stdio: "ignore" });
    rmSync(temp, { recursive: true, force: true });
    // after the directory is gone, so a failed remove leaves no worktree entry behind either
    spawnSync("git", ["worktree", "prune"], { cwd: repoRoot, stdio: "ignore" });
  };
  try {
    execFileSync("git", ["worktree", "add", "--detach", "--quiet", root, ref], { cwd: repoRoot, stdio: "pipe" });
    symlinkSync(realpathSync(join(repoRoot, "node_modules")), join(root, "node_modules"));
  } catch (error) {
    remove();
    throw error;
  }
  return { root, remove };
};

/** Runs `run` with the root to start the server from, and removes a checkout afterwards. */
export async function withServerRoot<T>(source: ServerSource, run: (root: string) => Promise<T>): Promise<T> {
  if (source.serverRef === undefined) return run(source.repoRoot);
  const checkout = (source.checkout ?? worktreeAt)(source.repoRoot, source.serverRef);
  try {
    return await run(checkout.root);
  } finally {
    checkout.remove();
  }
}
