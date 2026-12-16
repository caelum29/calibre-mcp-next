// `pnpm worktree:clean [--dry-run]`: removes the Remote Control worktrees under .claude/worktrees/ that are
// clean, merged and held by no live session, after one question, and says why it keeps each other one (#347).
// Artem runs it in his own terminal: an agent or a pipe, with no terminal on stdin, gets a dry run.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";
import { gh } from "./lib/gh-json.mjs";
import { cleanVerdict } from "./lib/worktree-clean.mjs";
import { liveSessions } from "./lib/worktree-lock.mjs";

const USAGE = "usage: pnpm worktree:clean [--dry-run]";
const SHORT_SHA = 7;
/** GitHub's largest page: the most commits of a PR that are read. */
const PAGE_SIZE = 100;

/** A mistake in the command line or the folder it runs in: printed without a stack, exit code 2. */
class UsageError extends Error {}

function runGit(cwd, args) {
  const run = spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8" });
  return { ok: run.status === 0, out: (run.stdout ?? "").trim(), reason: failure(run) };
}

function failure({ error, stderr }) {
  return error?.message ?? (stderr.trim().split("\n")[0] || "git gave no reason");
}

/** Git's output, or an error with git's reason. */
function git(cwd, args) {
  const { ok, out, reason } = runGit(cwd, args);
  if (!ok) throw new Error(reason);
  return out;
}

const commonDir = (cwd) => runGit(cwd, ["rev-parse", "--path-format=absolute", "--git-common-dir"]).out;

/** The main checkout of this repository: the parent of the git dir that its worktrees share. */
function mainCheckout() {
  const own = commonDir(import.meta.dirname);
  if (own === "" || commonDir(process.cwd()) !== own) {
    throw new UsageError(`worktree:clean: ${process.cwd()} is not inside this repository`);
  }
  return dirname(own);
}

/** The worktrees under .claude/worktrees/, as `git worktree list --porcelain` describes them. */
function listed(main) {
  const inside = `${join(main, ".claude/worktrees")}/`;
  return git(main, ["worktree", "list", "--porcelain"])
    .split("\n\n")
    .map((block) => {
      const fields = Object.fromEntries(block.split("\n").map((line) => line.split(/ (.*)/s, 2)));
      return {
        path: fields.worktree,
        branch: fields.branch?.replace("refs/heads/", ""),
        head: fields.HEAD,
        locked: "locked" in fields,
      };
    })
    .filter(({ path }) => path.startsWith(inside));
}

/** Whether a process with `pid` exists; one owned by another user still counts. */
function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}

/** The text of the worktree's lock file, or undefined when no session ever wrote one. */
function lockText(path) {
  try {
    return readFileSync(join(git(path, ["rev-parse", "--absolute-git-dir"]), "claude-sessions.json"), "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return undefined;
    throw error;
  }
}

/** What is in the worktree's folder: uncommitted files and live sessions, or why that cannot be read. */
function inspect(path) {
  try {
    // a user's status.showUntrackedFiles=no must not hide files that the removal would delete
    const dirty = git(path, ["status", "--porcelain", "--untracked-files=normal"]) !== "";
    return { dirty, liveSessions: liveSessions(lockText(path), isAlive) };
  } catch (error) {
    return { dirty: false, liveSessions: [], unreadable: error.message };
  }
}

/** A failed gh call: its reason ends the lookup for the worktree. */
class GhError extends Error {}

/** GitHub's answer for `path`; throws a GhError with gh's reason. */
function api(main, path) {
  const { value, failed } = gh(["api", `repos/{owner}/{repo}/${path}`], main);
  if (failed !== undefined) throw new GhError(failed);
  return value;
}

/** The merged PRs from `branch`, each with the commits GitHub holds for it. */
function mergedPulls(main, branch) {
  // REST, not `gh pr list`; it also finds a PR whose head branch was deleted after the merge
  const found = api(main, `pulls?head={owner}:${encodeURIComponent(branch)}&state=all&per_page=${PAGE_SIZE}`);
  return found
    .filter((pull) => pull.merged_at !== null)
    .map(({ number }) => {
      const commits = api(main, `pulls/${number}/commits?per_page=${PAGE_SIZE}`).map(({ sha }) => sha);
      // a full page may or may not be the last one: with one commit per page, page 101 is the 101st commit
      const truncated =
        commits.length === PAGE_SIZE &&
        api(main, `pulls/${number}/commits?per_page=1&page=${PAGE_SIZE + 1}`).length > 0;
      return { number, commits, truncated };
    });
}

/** What git and GitHub say about whether the worktree's work was merged. */
function mergeEvidence(main, { branch, head }) {
  if (runGit(main, ["merge-base", "--is-ancestor", head, "origin/main"]).ok) return { by: "main" };
  try {
    if (branch === undefined) {
      const pulls = api(main, `commits/${head}/pulls`);
      return { by: "head", pull: pulls.find((pull) => pull.merged_at !== null && pull.head.sha === head)?.number };
    }
    const pulls = mergedPulls(main, branch);
    if (pulls.length === 0) return { by: "branch", commits: [], pulls };
    const listed = runGit(main, ["rev-list", `origin/main..${head}`]);
    if (!listed.ok) return { by: "git-failed", reason: listed.reason };
    return { by: "branch", commits: listed.out.split("\n"), pulls };
  } catch (error) {
    if (!(error instanceof GhError)) throw error;
    return { by: "github-failed", reason: error.message };
  }
}

/** Each worktree under .claude/worktrees/ with its verdict. */
function judged(main) {
  const here = runGit(process.cwd(), ["rev-parse", "--show-toplevel"]).out;
  return listed(main).map((worktree) => {
    const copy = {
      ...worktree,
      ...inspect(worktree.path),
      current: worktree.path === here,
      merge: mergeEvidence(main, worktree),
    };
    return { ...copy, ...cleanVerdict(copy), name: relative(main, worktree.path) };
  });
}

function table(copies) {
  const rows = [
    ["path", "branch", "HEAD", "verdict", "reason"],
    ...copies.map(({ name, branch, head, verdict, reason }) => [
      name,
      branch ?? "detached",
      head.slice(0, SHORT_SHA),
      verdict,
      reason,
    ]),
  ];
  const widths = rows[0].map((_, column) => Math.max(...rows.map((row) => row[column].length)));
  return rows
    .map((row) =>
      row
        .map((cell, column) => cell.padEnd(widths[column]))
        .join("  ")
        .trimEnd(),
    )
    .join("\n");
}

const print = (text) => process.stdout.write(`${text}\n`);

/** The line typed after `question`; Ctrl-D answers nothing. */
async function ask(question) {
  process.stdout.write(question);
  // without readline's raw mode the terminal edits the line, and an answer typed early is not lost
  const lines = createInterface({ input: process.stdin, terminal: false });
  try {
    for await (const line of lines) return line.trim();
    return "";
  } finally {
    // an open stdin keeps the process running after the answer
    lines.close();
    // an empty line sets the outcome apart, also after Ctrl-D, which types no line end
    process.stdout.write("\n");
  }
}

/** Removes each worktree without --force, so git itself still refuses one with changes; the exit code. */
function removeAll(main, copies) {
  const refused = copies.filter(({ path, name }) => {
    const { ok, reason } = runGit(main, ["worktree", "remove", path]);
    print(ok ? `removed: ${name}` : `not removed: ${name}: ${reason}`);
    return !ok;
  });
  const pruned = runGit(main, ["worktree", "prune"]);
  if (!pruned.ok) print(`git worktree prune failed: ${pruned.reason}`);
  return refused.length === 0 && pruned.ok ? 0 : 1;
}

function dryRunFlag(argv) {
  try {
    return parseArgs({ args: argv, options: { "dry-run": { type: "boolean" } } }).values["dry-run"] ?? false;
  } catch {
    throw new UsageError(USAGE);
  }
}

async function run(argv) {
  const dryRun = dryRunFlag(argv);
  const root = mainCheckout();
  const fetched = runGit(root, ["fetch", "--quiet", "origin", "main"]);
  if (!fetched.ok) {
    print(`git fetch origin main failed, so this uses the origin/main already here: ${fetched.reason}`);
  }
  const copies = judged(root);
  print(table(copies));
  const removable = copies.filter(({ verdict }) => verdict === "remove");
  if (dryRun) {
    print("Dry run: nothing removed.");
    return 0;
  }
  if (!process.stdin.isTTY) {
    print(
      "stdin is not a terminal, so this was a dry run: nothing removed. Run it in your own terminal to remove them.",
    );
    return 0;
  }
  if (removable.length === 0) {
    print("Nothing to remove.");
    return 0;
  }
  const answer = await ask(`Remove ${removable.length} worktree${removable.length === 1 ? "" : "s"}? [y/N] `);
  if (answer !== "y" && answer !== "yes") {
    print("Nothing removed.");
    return 0;
  }
  return removeAll(root, removable);
}

try {
  process.exitCode = await run(process.argv.slice(2));
} catch (error) {
  if (!(error instanceof UsageError)) throw error;
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 2;
}
