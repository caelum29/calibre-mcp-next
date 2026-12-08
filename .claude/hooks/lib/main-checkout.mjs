// What the SessionStart hook tells a session about the main checkout (#313). Claude Desktop runs its
// dist/main.js and every hook runs its files, so a session must not work there, and must hear when
// that checkout is behind origin/main: hook fixes merged since then do not run. Reads git only, no fetch.
import { spawnSync } from "node:child_process";
import { dirname } from "node:path";
import { behindWarning, isMainCheckout, MAIN_CHECKOUT_WARNING } from "../../../scripts/lib/desktop-build.mjs";

/** Git's trimmed output in `cwd`, or undefined when git fails. */
function git(cwd, ...args) {
  const run = spawnSync("git", args, { cwd, encoding: "utf8" });
  return run.status === 0 ? run.stdout.trim() : undefined;
}

/** The behind-origin/main warning for the main checkout at `main`, or undefined. */
function behindWarningOf(main) {
  // the last fetched origin/main: a checkout without one has nothing to compare
  const count = git(main, "rev-list", "--count", "HEAD..origin/main");
  const sha = git(main, "rev-parse", "--short", "HEAD");
  return count === undefined || sha === undefined ? undefined : behindWarning(Number(count), sha);
}

/** The warnings for a session whose working tree is `toplevel`; none outside git. */
export function mainCheckoutWarnings(toplevel) {
  const common = git(toplevel, "rev-parse", "--path-format=absolute", "--git-common-dir");
  if (common === undefined) return [];
  const lines = isMainCheckout(toplevel, common) ? [MAIN_CHECKOUT_WARNING] : [];
  const behind = behindWarningOf(dirname(common));
  return behind === undefined ? lines : [...lines, behind];
}
