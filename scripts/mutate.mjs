// `pnpm mutate`: mutation testing of the src/ files this branch changes against main (ADR-0018).
// Report only: the exit code is 0 whatever the score, so read the surviving mutants it prints.
// `pnpm mutate --mutate <files>` mutates other files; further arguments go to `stryker run`.
import { execFileSync, spawnSync } from "node:child_process";

function git(...args) {
  return execFileSync("git", args, { encoding: "utf8" }).split("\n").filter(Boolean);
}

/** Committed, uncommitted and untracked src/ files that differ from where the branch left main. */
function changedSources() {
  const [base] = git("merge-base", "origin/main", "HEAD");
  const tracked = git("diff", "--name-only", "--diff-filter=ACMR", base, "--", "src");
  const untracked = git("ls-files", "--others", "--exclude-standard", "--", "src");
  return [...tracked, ...untracked].filter((file) => file.endsWith(".ts"));
}

function mutate(args) {
  const chosen = args.some((arg) => arg === "-m" || arg.startsWith("--mutate"));
  const files = chosen ? [] : changedSources();
  if (!chosen && files.length === 0) {
    process.stdout.write("mutate: no src/ file differs from origin/main, nothing to mutate.\n");
    return 0;
  }
  const scope = chosen ? [] : ["--mutate", files.join(",")];
  const run = spawnSync("stryker", ["run", ...scope, ...args], { stdio: "inherit" });
  return run.status ?? 1;
}

process.exitCode = mutate(process.argv.slice(2));
