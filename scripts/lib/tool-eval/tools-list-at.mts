// The tools/list each side of a change serves, for the eval's change filter (#184): the head is this
// checkout; the base is the merge-base, checked out in a throwaway worktree on this checkout's
// node_modules, as `pnpm red` does. Listing tools never reaches Calibre, so no Content Server is needed.
import { execFileSync } from "node:child_process";
import type { CatalogTool } from "./case.mjs";
import type { Side } from "./path-filter.mjs";
import { withServerRoot } from "./server-root.mjs";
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
  return withServerRoot({ repoRoot, serverRef: base }, listedAt);
}

/** Reads tools/list on either side of the change since `ref`. */
export function toolsListAt(repoRoot: string, ref: string): (side: Side) => Promise<readonly CatalogTool[]> {
  return (side) => (side === "head" ? listedAt(repoRoot) : listedAtBase(repoRoot, ref));
}
