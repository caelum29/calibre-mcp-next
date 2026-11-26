// `pnpm mutate`: mutation testing of the src/ files this branch changes against main (ADR-0018).
// Report only: the exit code is 0 whatever the score, so read the surviving mutants it prints.
// `pnpm mutate --mutate <files>` mutates other files; further arguments go to `stryker run`.
// The report also lists results the incremental file keeps from earlier runs on other files;
// delete reports/stryker-incremental.json to see only this run's files.
import { execFileSync, spawnSync } from "node:child_process";

// -z keeps git from quoting unusual file names; plain one-line output still splits on the newline.
function git(...args) {
  return execFileSync("git", args, { encoding: "utf8" })
    .split(/[\0\n]/)
    .filter(Boolean);
}

/** Committed, uncommitted and untracked src/ files that differ from where the branch left main. */
function changedSources() {
  const [base] = git("merge-base", "origin/main", "HEAD");
  const tracked = git("diff", "-z", "--name-only", "--diff-filter=ACMR", base, "--", "src");
  const untracked = git("ls-files", "-z", "--others", "--exclude-standard", "--", "src");
  return [...tracked, ...untracked].filter((file) => file.endsWith(".ts"));
}

function stryker(args) {
  const run = spawnSync("stryker", ["run", ...args], { stdio: "inherit" });
  if (run.error) {
    process.stderr.write(`mutate: cannot start stryker (run it as \`pnpm mutate\`): ${run.error.message}\n`);
  }
  return run.status ?? 1;
}

function mutate(args) {
  if (args.some((arg) => arg === "-m" || arg.startsWith("--mutate"))) {
    return stryker(args);
  }
  const files = changedSources();
  if (files.length === 0) {
    process.stdout.write("mutate: no src/ .ts file added or changed since origin/main, nothing to mutate.\n");
    return 0;
  }
  return stryker(["--mutate", files.join(","), ...args]);
}

process.exitCode = mutate(process.argv.slice(2));
