// `pnpm desktop [<ref>|--after-merge]`: builds Claude Desktop's server in the main checkout from any
// checkout (#313); only this changes what its `calibre-next` entry runs. Default ref: origin/main.
// `--after-merge` is for a session, so it skips when a build would disturb other work (#879).
import { spawnSync } from "node:child_process";
import { rmSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { desktopRef, dirtyRefusal, skippedLine, skipReason } from "./lib/desktop-build.mjs";
import { commitPulls, inspect, isOnMain, listWorktrees, mergeEvidence, runGit } from "./lib/worktree-read.mjs";

/** A failed step: printed as one line without a stack. */
class StepError extends Error {}

/**
 * Runs `[command, ...args]` in `cwd` and returns its output, or shows it in the terminal when `show`;
 * throws a StepError that names `step` and the reason.
 */
function run(step, [command, ...args], { cwd, show = false }) {
  const stdio = show ? "inherit" : "pipe";
  const result = spawnSync(command, args, { cwd, encoding: "utf8", stdio: ["ignore", stdio, stdio] });
  if (result.status === 0) return (result.stdout ?? "").trim();
  const reason = result.error?.message ?? (result.stderr ?? "").trim().split("\n")[0];
  throw new StepError(`pnpm desktop: ${step} failed${reason ? `: ${reason}` : ` (exit ${result.status})`}`);
}

/** The main checkout: the parent of the git dir every worktree of this repository shares. */
function mainCheckout() {
  const argv = ["git", "rev-parse", "--path-format=absolute", "--git-common-dir"];
  const common = run("find the main checkout", argv, { cwd: import.meta.dirname });
  return dirname(common);
}

/** One worktree as the skip rules see it; `here` is the worktree the command runs in. */
function worktreeFacts(main, here, { path, branch, head }) {
  const name = relative(main, path);
  const current = path === here;
  if (current) return { name, branch, current, dirty: false, liveSessions: [] };
  const seen = inspect(path, { strictLock: true });
  // GitHub is asked only about a worktree somebody works in
  const merge = seen.liveSessions.length > 0 ? mergeEvidence(main, { branch, head }) : undefined;
  return { name, branch, current, ...seen, merge };
}

/** The commit the main checkout holds, as the skip rules see it. */
function mainCheckoutHead(main) {
  const { ok, out: sha, reason } = runGit(main, ["rev-parse", "HEAD"]);
  if (!ok) return { unreadable: reason };
  return { sha, evidence: isOnMain(main, sha) ? { by: "main" } : commitPulls(main, sha) };
}

/** Fetches, then says why `--after-merge` must not build in `main`, or undefined. */
function afterMergeSkip(main) {
  const fetched = runGit(main, ["fetch", "--quiet", "origin"]);
  // without a fetch origin/main may be old, so nothing can be judged: a skip, not a failed build
  if (!fetched.ok) return skippedLine(`git fetch origin failed: ${fetched.reason}`);
  const here = runGit(process.cwd(), ["rev-parse", "--show-toplevel"]).out;
  // not the main checkout: the hand-check rule judges its HEAD, and a dirty one is refused before this
  try {
    const linked = listWorktrees(main).filter(({ path }) => path !== main);
    const worktrees = linked.map((worktree) => worktreeFacts(main, here, worktree));
    return skipReason(worktrees, mainCheckoutHead(main));
  } catch (error) {
    return skippedLine(`could not judge the worktrees: ${error.message}`);
  }
}

function build(ref, afterMerge) {
  const main = mainCheckout();
  // gitignored files (node_modules, dist, .env, worktrees) do not count
  const status = run("git status", ["git", "status", "--porcelain", "--untracked-files=normal"], { cwd: main });
  const refusal = dirtyRefusal(status, main);
  if (refusal !== undefined) throw new StepError(refusal);
  if (!afterMerge) run("git fetch origin", ["git", "fetch", "--quiet", "origin"], { cwd: main });
  const skip = afterMerge ? afterMergeSkip(main) : undefined;
  if (skip !== undefined) {
    process.stdout.write(`${skip}\n`);
    return;
  }
  // git leaves the checkout where it was when it cannot switch
  run(`git switch --detach ${ref}`, ["git", "switch", "--quiet", "--detach", ref], { cwd: main });
  // dist/ holds only this ref's build: a file the ref no longer has must not stay behind
  rmSync(join(main, "dist"), { recursive: true, force: true });
  run("pnpm install", ["pnpm", "install", "--frozen-lockfile"], { cwd: main, show: true });
  run("pnpm build", ["pnpm", "build"], { cwd: main, show: true });
  const sha = run("git rev-parse", ["git", "rev-parse", "--short", "HEAD"], { cwd: main });
  process.stdout.write(
    `Built ${sha} (${ref}) in ${main}.\nRestart Claude Desktop (or turn the calibre-next connector off and on) to load the new build.\n`,
  );
}

const parsed = desktopRef(process.argv.slice(2));
if ("usage" in parsed) {
  process.stderr.write(`${parsed.usage}\n`);
  process.exitCode = 2;
} else {
  try {
    build(parsed.ref, parsed.afterMerge);
  } catch (error) {
    if (!(error instanceof StepError)) throw error;
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
}
