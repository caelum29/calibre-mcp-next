// What the SessionStart hook tells a session about the main checkout (#313). Claude Desktop runs its
// dist/main.js and every hook runs its files, so a session must not work there, and must hear when
// that checkout is behind origin/main (retro 19). Reads git only: no fetch, no network.
import { spawnSync } from "node:child_process";
import { dirname } from "node:path";
import { behindWarning, isMainCheckout } from "../../../scripts/lib/desktop-build.mjs";

const MAIN_WARNING = "This folder is Claude Desktop's build; work in a worktree.";

/** Git's trimmed output in `cwd`, or undefined when git fails. */
function git(cwd, ...args) {
  const run = spawnSync("git", args, { cwd, encoding: "utf8" });
  return run.status === 0 ? run.stdout.trim() : undefined;
}

/** The behind-origin/main warning for the main checkout at `main`, or undefined. */
function behind(main) {
  // the last fetched origin/main: a checkout without one has nothing to compare
  const count = git(main, "rev-list", "--count", "HEAD..origin/main");
  const sha = git(main, "rev-parse", "--short", "HEAD");
  return count === undefined || sha === undefined ? undefined : behindWarning(Number(count), sha);
}

/** The warnings for a session whose working tree holds `cwd`; none outside git. */
export function mainCheckoutWarnings(cwd) {
  const toplevel = git(cwd, "rev-parse", "--show-toplevel");
  const common = git(cwd, "rev-parse", "--path-format=absolute", "--git-common-dir");
  if (toplevel === undefined || common === undefined) return [];
  const lines = isMainCheckout(toplevel, common) ? [MAIN_WARNING] : [];
  const late = behind(dirname(common));
  return late === undefined ? lines : [...lines, late];
}
