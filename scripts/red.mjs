// `pnpm red <test files…>` (#167): runs the named tests against the src/ of the merge-base with
// origin/main, in a throwaway worktree, to prove a RED test fails without the branch's code
// (ADR-0014). `--repeat <n>` is the flake probe; `--count` prints the base's own test totals.
import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve, sep } from "node:path";
import { countLine, redArgs, redReport, vitestRun } from "./lib/red.mjs";

const USAGE = "usage: pnpm red [--repeat <n>] <test files…> | pnpm red --count";
const HELP = `${USAGE}
  <test files…>  run them, with this checkout's whole test/ (uncommitted changes too), against the
                 src/ of the merge-base with origin/main; exit 0 when each fails there, 1 when one does not
  --repeat <n>   run them n times and count the runs each failed in (the flake probe)
  --count        run the merge-base's own suite, whole, and print its totals in one line`;
// the end of vitest's own output, shown when it wrote no report
const TAIL_LINES = 40;

// the exit code an expected failure ends the run with, told apart from a bug, which keeps its stack
const EXIT = Symbol("exit code");

/** A usage or git error: printed without a stack, exit code 2. */
const fatal = (message) => Object.assign(new Error(message), { [EXIT]: 2 });

// Ctrl-C or a TERM signal: the worktree is still removed, then the exit code is 128 + the signal
const SIGNAL_NUMBER = { SIGHUP: 1, SIGINT: 2, SIGTERM: 15 };
const interrupted = (signal) => Object.assign(new Error(""), { [EXIT]: 128 + SIGNAL_NUMBER[signal] });

const signals = { received: undefined, child: undefined };
for (const signal of Object.keys(SIGNAL_NUMBER)) {
  process.on(signal, () => {
    signals.received ??= signal;
    // a terminal's Ctrl-C reaches vitest by itself; a signal sent to this process alone does not
    signals.child?.kill(signal);
  });
}

function git(cwd, ...args) {
  const run = spawnSync("git", args, { cwd, encoding: "utf8" });
  // a Ctrl-C reaches git too: that is an interruption, not a git error
  checkSignal();
  if (run.status !== 0) throw fatal(`red: git ${args.join(" ")} failed: ${run.stderr.trim()}`);
  return run.stdout.trim();
}

/** The named files as paths under test/, the only folder copied onto the base; each must exist here. */
function namedFiles(cwd, files) {
  return files.map((file) => {
    const path = relative(cwd, resolve(cwd, file));
    if (!statSync(join(cwd, path), { throwIfNoEntry: false })?.isFile()) {
      throw fatal(`red: ${file} is not a file in this checkout`);
    }
    if (!path.startsWith(`test${sep}`)) {
      throw fatal(`red: ${file} is not under test/, the only folder copied onto the base`);
    }
    return path;
  });
}

/** The base's tree with this checkout's node_modules linked in and, for named files, its test/. */
function prepare(cwd, tree, copyTests) {
  symlinkSync(realpathSync(join(cwd, "node_modules")), join(tree, "node_modules"));
  if (!copyTests) return;
  rmSync(join(tree, "test"), { recursive: true, force: true });
  cpSync(join(cwd, "test"), join(tree, "test"), { recursive: true, verbatimSymlinks: true });
}

function removeWorktree(cwd, { temp, tree }) {
  // the link goes first, so nothing that removes the tree can reach into the checkout's node_modules
  rmSync(join(tree, "node_modules"), { force: true });
  spawnSync("git", ["worktree", "remove", "--force", tree], { cwd });
  // prune after the directory is gone, so a failed remove leaves no worktree entry behind either
  rmSync(temp, { recursive: true, force: true });
  spawnSync("git", ["worktree", "prune"], { cwd });
}

function checkSignal() {
  if (signals.received !== undefined) throw interrupted(signals.received);
}

/** One `vitest run` in the tree, never through pnpm (its deps check refuses a linked node_modules). */
async function vitest({ temp, tree }, files, index) {
  checkSignal();
  const report = join(temp, `vitest-${index}.json`);
  const args = ["run", ...files.map((file) => join(tree, file)), "--reporter=json", `--outputFile=${report}`];
  const child = spawn(join(tree, "node_modules", ".bin", "vitest"), args, {
    cwd: tree,
    stdio: ["ignore", "pipe", "pipe"],
  });
  signals.child = child;
  let output = "";
  child.stdout.on("data", (chunk) => (output += chunk));
  child.stderr.on("data", (chunk) => (output += chunk));
  const status = await new Promise((done) => {
    child.on("close", done);
  });
  signals.child = undefined;
  checkSignal();
  if (!existsSync(report)) {
    const tail = output.trimEnd().split("\n").slice(-TAIL_LINES).join("\n");
    throw fatal(`${tail}\nred: vitest exited ${status} on the base and wrote no report, see above`);
  }
  return vitestRun(readFileSync(report, "utf8"), tree);
}

async function report(args, worktree, base) {
  if (args.mode === "count") {
    const run = await vitest(worktree, [], 0);
    process.stdout.write(`${countLine(base, run.totals)}\n`);
    return 0;
  }
  const runs = [];
  for (let index = 0; index < args.repeat; index += 1) runs.push(await vitest(worktree, args.files, index));
  const { code, lines } = redReport({ base, files: args.files, runs });
  process.stdout.write(`${lines.join("\n")}\n`);
  return code;
}

async function main(argv) {
  const parsed = redArgs(argv);
  if (parsed.mode === "usage") throw fatal(`${HELP}\nred: ${parsed.reason}`);
  const cwd = process.cwd();
  const args = parsed.mode === "files" ? { ...parsed, files: namedFiles(cwd, parsed.files) } : parsed;
  if (!existsSync(join(cwd, "node_modules"))) throw fatal("red: no node_modules here: run pnpm install first");
  const base = git(cwd, "merge-base", "origin/main", "HEAD");
  const temp = realpathSync(mkdtempSync(join(tmpdir(), "pnpm-red-")));
  const worktree = { temp, tree: join(temp, "base") };
  try {
    git(cwd, "worktree", "add", "--detach", "--quiet", worktree.tree, base);
    prepare(cwd, worktree.tree, args.mode === "files");
    return await report(args, worktree, base.slice(0, 7));
  } finally {
    removeWorktree(cwd, worktree);
  }
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  if (error[EXIT] === undefined) throw error;
  if (error.message !== "") process.stderr.write(`${error.message}\n`);
  process.exitCode = error[EXIT];
}
