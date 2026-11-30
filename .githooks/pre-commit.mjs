// Git pre-commit hook: formats the staged files with oxfmt and lints the staged code with oxlint, so
// files edited through Bash, which the edit hook never sees, cannot be committed broken (#79). It also
// refuses a staged edit to a RED test line, which CI would refuse only after the commit (#247).
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join } from "node:path";
import { FORMAT, LINT } from "../.claude/hooks/lib/checked-files.mjs";
import { frozenCheck, HEADING, TEST_FILE } from "../scripts/lib/frozen-check.mjs";

// The worktree the commit runs in, where git starts the hook, not this file's checkout: git may run
// another checkout's .githooks (#122). Its tools, index and files are the ones to check.
const root = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
const bin = (name) => join(root, "node_modules", ".bin", name);

const run = (command, args, input) =>
  spawnSync(command, args, { cwd: root, input, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });

function git(...args) {
  const out = run("git", ["--literal-pathspecs", ...args]);
  if (out.status !== 0) throw new Error(`git ${args[0]} failed: ${out.stderr}`);
  return out.stdout;
}

const nulList = (...args) =>
  git(...args)
    .split("\0")
    .filter(Boolean);

/** Staged files by what happens to them. A symlink is never touched: the tools would follow it. */
function stagedFiles() {
  const staged = nulList("diff", "--cached", "--name-only", "-z", "--diff-filter=ACMR");
  const links = new Set(
    nulList("ls-files", "--stage", "-z")
      .filter((entry) => entry.startsWith("120000 "))
      .map((entry) => entry.slice(entry.indexOf("\t") + 1)),
  );
  // `git commit <path>` runs the hook on a temporary index: re-staging there would leave the real
  // index with the unformatted version, so such a commit is only checked.
  const pathCommit = basename(process.env.GIT_INDEX_FILE ?? "").startsWith("next-index-");
  // Partial: the staged content is not what is on disk (unstaged hunks, or deleted since).
  const unstaged = new Set(nulList("diff", "--name-only", "-z"));
  const files = staged.filter((file) => !links.has(file));
  return {
    rewritable: files.filter((file) => !pathCommit && !unstaged.has(file)),
    checkOnly: files.filter((file) => pathCommit || unstaged.has(file)),
    partial: unstaged,
  };
}

/** Rewrites the files and stages the result. Returns what the committer has to fix. */
function formatAndStage(files) {
  if (files.length === 0) return [];
  // Ignored paths (vendored skills, the skills lock) match nothing, which is not an error here.
  const out = run(bin("oxfmt"), ["--no-error-on-unmatched-pattern", ...files]);
  // Stage even after a failure: oxfmt has rewritten the files it could parse. `-u` also takes a
  // force-added file in an ignored directory.
  git("add", "-u", "--", ...files);
  return out.status === 0 ? [] : [`${out.stdout}${out.stderr}pre-commit: oxfmt failed, see above`];
}

// Re-staging a partially staged file would commit its unstaged hunks, so only check the staged content.
function checkStaged(file) {
  const staged = git("show", `:${file}`);
  const out = run(bin("oxfmt"), [`--stdin-filepath=${file}`], staged);
  if (out.status === 0 && out.stdout === staged) return [];
  return [
    `${out.stderr}pre-commit: ${file} has unstaged changes (or the commit names paths), so it was not ` +
      "re-staged, and its staged content is not formatted: format the file and stage what you want to commit",
  ];
}

const oxlint = (files) => run(bin("oxlint"), ["--no-error-on-unmatched-pattern", ...files]);

// The staged content of a partial file is not on disk: lint a copy next to it, so imports resolve.
function lintStagedCopy(file) {
  const copy = join(dirname(file), `pre-commit-staged.${basename(file)}`);
  // `wx`: never overwrite a file that happens to have this name.
  writeFileSync(join(root, copy), git("show", `:${file}`), { flag: "wx" });
  try {
    const out = oxlint([copy]);
    return { status: out.status, stdout: out.stdout.replaceAll(copy, file), stderr: out.stderr };
  } finally {
    rmSync(join(root, copy));
  }
}

function lint(files, partial) {
  // A partial install: CI's static check still catches lint.
  if (files.length > 0 && !existsSync(bin("oxlint"))) {
    process.stderr.write(
      "pre-commit: node_modules/.bin/oxlint is missing, nothing linted (run `pnpm worktree:setup`)\n",
    );
    return [];
  }
  const whole = files.filter((file) => !partial.has(file));
  const all = whole.length > 0 ? oxlint(whole) : { status: 0 };
  // One run per file only after a failure, to name the files to fix.
  const failed = all.status === 0 ? [] : whole.filter((file) => oxlint([file]).status !== 0);
  const copies = files.filter((file) => partial.has(file)).map((file) => ({ file, out: lintStagedCopy(file) }));
  const badCopies = copies.filter(({ out }) => out.status !== 0);
  if (all.status === 0 && badCopies.length === 0) return [];
  const outputs = [all.status === 0 ? undefined : all, ...badCopies.map(({ out }) => out)].filter(Boolean);
  // An error that only shows with the files together names them all.
  const wholeBad = all.status === 0 || failed.length > 0 ? failed : whole;
  const names = [...wholeBad, ...badCopies.map(({ file }) => file)].join(", ");
  const report = outputs.map((out) => `${out.stdout}${out.stderr}`).join("");
  return [`${report}pre-commit: fix the lint errors in ${names}, then stage and commit again`];
}

const formatted = (files) => files.filter((file) => FORMAT.has(extname(file)));

function formatAndLint() {
  const { rewritable, checkOnly, partial } = stagedFiles();
  const code = [...rewritable, ...checkOnly].filter((file) => LINT.has(extname(file)));
  return [
    ...formatAndStage(formatted(rewritable)),
    ...formatted(checkOnly).flatMap(checkStaged),
    ...lint(code, partial),
  ];
}

// RED lines are compared with the branch's merge-base with main, as the PR job compares them
const BASE = "origin/main";
// `--no-verify` is refused by the guard-git hook, so a real Frozen-test exception needs its own way
const EXCEPTION = "CALIBRE_MCP_FROZEN_EXCEPTION";

const REFUSED =
  `pre-commit: restore the RED test lines above (ADR-0014). For a real exception, commit with ` +
  `${EXCEPTION}=<file>[,<file>…] and add a ${HEADING} section to the PR body that names each file and why. ` +
  "Amending the RED commit is checked too: its lines are at HEAD, so an amend that changes them needs the variable as well.";

/** The files the committer let through by name, for a Frozen-test exception the PR body will explain. */
function exceptedFiles() {
  return (
    (process.env[EXCEPTION] ?? "")
      .split(",")
      // paths are from the repository root, where git starts the hook
      .map((file) => file.trim().replace(/^\.\//, ""))
      .filter(Boolean)
  );
}

/** The frozen check over the staged index, when the commit stages a test file (ADR-0014). */
function frozenProblems() {
  if (!nulList("diff", "--cached", "--name-only", "-z").some((file) => TEST_FILE.test(file))) return [];
  // a clone without the remote (or not yet fetched) has no merge-base: CI still checks the PR
  if (run("git", ["rev-parse", "--verify", "--quiet", `${BASE}^{commit}`]).status !== 0) {
    process.stderr.write(`pre-commit: ${BASE} is not there, RED test lines not checked (run \`git fetch origin\`)\n`);
    return [];
  }
  const excepted = exceptedFiles();
  const { code, report } = frozenCheck({ cwd: root, base: BASE, against: "index", excepted });
  if (code === 1) return [`${report}\n${REFUSED}`];
  if (code === 2) process.stderr.write(`pre-commit: RED test lines not checked: ${report}\n`);
  // the report lists each changed RED line above its summary, so more than one line means some went through
  else if (report.includes("\n")) {
    const files = excepted.join(", ");
    process.stderr.write(
      `${report}\npre-commit: ${EXCEPTION} lets RED line changes in ${files} through: the PR body needs a ${HEADING} section that names each file and why (ADR-0014)\n`,
    );
  }
  return [];
}

// the frozen check needs only git, so it runs without node_modules too
const tools = existsSync(bin("oxfmt"));
if (!tools) {
  process.stderr.write(
    "pre-commit: node_modules/.bin/oxfmt is missing, nothing formatted or linted (run `pnpm worktree:setup`)\n",
  );
}
const problems = [...(tools ? formatAndLint() : []), ...frozenProblems()];
if (problems.length > 0) {
  process.stderr.write(`${problems.join("\n")}\n`);
  process.exitCode = 1;
}
