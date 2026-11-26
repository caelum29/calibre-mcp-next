// Git pre-commit hook: formats the staged files with oxfmt and lints the staged code with oxlint, so
// files edited through Bash, which the edit hook never sees, cannot be committed broken (#79).
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { extname, join } from "node:path";
import { FORMAT, LINT } from "../.claude/hooks/lib/checked-files.mjs";

// From the hook's own location: each worktree runs its own copy with its own node_modules.
const root = join(import.meta.dirname, "..");
const bin = (name) => join(root, "node_modules", ".bin", name);

const run = (command, args, input) =>
  spawnSync(command, args, { cwd: root, input, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });

function git(...args) {
  const out = run("git", ["--literal-pathspecs", ...args]);
  if (out.status !== 0) throw new Error(`git ${args[0]} failed: ${out.stderr}`);
  return out.stdout;
}

const changed = (...args) =>
  git("diff", "--name-only", "-z", ...args)
    .split("\0")
    .filter(Boolean);

/** Rewrites the files and stages the result. Returns what the committer has to fix. */
function formatAndStage(files) {
  if (files.length === 0) return [];
  // Ignored paths (vendored skills, the skills lock) match nothing, which is not an error here.
  const out = run(bin("oxfmt"), ["--no-error-on-unmatched-pattern", ...files]);
  if (out.status !== 0) return [`${out.stdout}${out.stderr}pre-commit: oxfmt failed, see above`];
  git("add", "--", ...files);
  return [];
}

// Re-staging a partially staged file would commit its unstaged hunks, so only check the staged content.
function checkStaged(file) {
  const staged = git("show", `:${file}`);
  const out = run(bin("oxfmt"), [`--stdin-filepath=${file}`], staged);
  if (out.status === 0 && out.stdout === staged) return [];
  return [
    `${out.stderr}pre-commit: ${file} has unstaged changes and its staged content is not formatted: ` +
      "format the file and stage what you want to commit",
  ];
}

const oxlint = (files) => run(bin("oxlint"), ["--no-error-on-unmatched-pattern", ...files]);

function lint(files) {
  if (files.length === 0) return [];
  const all = oxlint(files);
  if (all.status === 0) return [];
  // One more run per file, only on failure, to name the files to fix.
  const bad = files.filter((file) => oxlint([file]).status !== 0);
  const names = (bad.length > 0 ? bad : files).join(", ");
  return [`${all.stdout}${all.stderr}pre-commit: fix the lint errors in ${names}, then stage and commit again`];
}

function check() {
  const staged = changed("--cached", "--diff-filter=ACMR");
  const unstaged = new Set(changed());
  const formatted = staged.filter((file) => FORMAT.has(extname(file)));
  return [
    ...formatAndStage(formatted.filter((file) => !unstaged.has(file))),
    ...formatted.filter((file) => unstaged.has(file)).flatMap(checkStaged),
    ...lint(staged.filter((file) => LINT.has(extname(file)) && existsSync(join(root, file)))),
  ];
}

if (!existsSync(bin("oxfmt"))) {
  process.stderr.write(
    "pre-commit: node_modules/.bin/oxfmt is missing, nothing formatted or linted (run `pnpm worktree:setup`)\n",
  );
} else {
  const problems = check();
  if (problems.length > 0) {
    process.stderr.write(`${problems.join("\n")}\n`);
    process.exitCode = 1;
  }
}
