// `pnpm worktree:clean [--dry-run]`: removes the Remote Control worktrees under .claude/worktrees/ that are
// clean, merged and held by no live session, after one question, and says why it keeps each other one (#347).
// Artem runs it in his own terminal: an agent or a pipe, with no terminal on stdin, gets a dry run.
import { dirname, join, relative } from "node:path";
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";
import { cleanVerdict } from "./lib/worktree-clean.mjs";
import { inspect, listWorktrees, mergeEvidence, runGit } from "./lib/worktree-read.mjs";

const USAGE = "usage: pnpm worktree:clean [--dry-run]";
const SHORT_SHA = 7;

/** A mistake in the command line or the folder it runs in: printed without a stack, exit code 2. */
class UsageError extends Error {}

const commonDir = (cwd) => runGit(cwd, ["rev-parse", "--path-format=absolute", "--git-common-dir"]).out;

/** The main checkout of this repository: the parent of the git dir that its worktrees share. */
function mainCheckout() {
  const own = commonDir(import.meta.dirname);
  if (own === "" || commonDir(process.cwd()) !== own) {
    throw new UsageError(`worktree:clean: ${process.cwd()} is not inside this repository`);
  }
  return dirname(own);
}

/** The worktrees under .claude/worktrees/. */
function listed(main) {
  const inside = `${join(main, ".claude/worktrees")}/`;
  return listWorktrees(main).filter(({ path }) => path.startsWith(inside));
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
