// The tools/list each side of a change serves, for the eval's change filter (#184): the head is this
// checkout; the base is the merge-base, checked out in a throwaway worktree on this checkout's
// node_modules, as `pnpm red` does. Listing tools never reaches Calibre, so no Content Server is needed.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CatalogTool } from "./case.mjs";
import type { Side } from "./path-filter.mjs";
import { connectServer } from "./server-tools.mjs";

// nothing listens here, and nothing is asked: tools/list needs no Content Server
const NO_SERVER = "http://127.0.0.1:9";

const git = (cwd: string, ...args: string[]): string =>
  execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

/** The tools the server started from `root` lists. */
async function listedAt(root: string): Promise<readonly CatalogTool[]> {
  const server = await connectServer(root, NO_SERVER);
  try {
    return server.catalog;
  } finally {
    await server.close();
  }
}

/** The tools the merge-base of `ref` and HEAD lists, from a worktree removed afterwards. */
async function listedAtBase(repoRoot: string, ref: string): Promise<readonly CatalogTool[]> {
  const base = git(repoRoot, "merge-base", ref, "HEAD");
  const temp = realpathSync(mkdtempSync(join(tmpdir(), "tool-eval-base-")));
  const tree = join(temp, "base");
  try {
    git(repoRoot, "worktree", "add", "--detach", "--quiet", tree, base);
    symlinkSync(realpathSync(join(repoRoot, "node_modules")), join(tree, "node_modules"));
    return await listedAt(tree);
  } finally {
    // the link goes first, so removing the tree cannot reach into this checkout's node_modules
    rmSync(join(tree, "node_modules"), { force: true });
    spawnSync("git", ["worktree", "remove", "--force", tree], { cwd: repoRoot, stdio: "ignore" });
    rmSync(temp, { recursive: true, force: true });
    // after the directory is gone, so a failed remove leaves no worktree entry behind either
    spawnSync("git", ["worktree", "prune"], { cwd: repoRoot, stdio: "ignore" });
  }
}

/** Reads tools/list on either side of the change since `ref`. */
export function toolsListAt(repoRoot: string, ref: string): (side: Side) => Promise<readonly CatalogTool[]> {
  return (side) => (side === "head" ? listedAt(repoRoot) : listedAtBase(repoRoot, ref));
}
