// `pnpm mutate`: mutation testing of the src/ lines this branch changes against main (ADR-0018).
// Report only: the exit code is 0 whatever the score. It ends with the surviving mutants on the
// changed lines, the ones to kill or explain. A moved file counts only its edited lines (retro 6).
// `pnpm mutate --mutate <files>` mutates other files; further arguments go to `stryker run`.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { changedLines, mutateTargets, survivorsOn } from "./lib/changed-lines.mjs";

const REPORT = "reports/mutation/mutation.json";

const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });

/** The src/ .ts lines that differ from where the branch left main: committed, uncommitted, untracked. */
function changedSources() {
  const base = git("merge-base", "origin/main", "HEAD").trim();
  const tracked = changedLines(git("diff", "-U0", "-M", "--no-color", base, "--", "src"));
  // an untracked file is new in every line
  const untracked = git("ls-files", "-z", "--others", "--exclude-standard", "--", "src").split("\0").filter(Boolean);
  const whole = untracked.map((file) => [file, [[1, readFileSync(file, "utf8").split("\n").length]]]);
  const all = { ...tracked, ...Object.fromEntries(whole) };
  return Object.fromEntries(Object.entries(all).filter(([file]) => file.endsWith(".ts")));
}

function stryker(args) {
  const run = spawnSync("stryker", ["run", ...args], { stdio: "inherit" });
  if (run.error) {
    process.stderr.write(`mutate: cannot start stryker (run it as \`pnpm mutate\`): ${run.error.message}\n`);
  }
  return run.status ?? 1;
}

function printSurvivors(changed) {
  if (!existsSync(REPORT)) return;
  const survivors = survivorsOn(JSON.parse(readFileSync(REPORT, "utf8")), changed);
  const lines = survivors.map(
    (s) => `  ${s.file}:${s.line}:${s.column} ${s.status} ${s.mutator} → ${s.replacement ?? ""}`,
  );
  process.stdout.write(`\nmutate: ${survivors.length} survivor(s) on changed lines\n${lines.join("\n")}\n`);
}

function mutate(args) {
  if (args.some((arg) => arg === "-m" || arg.startsWith("--mutate"))) {
    return stryker(args);
  }
  const changed = changedSources();
  const targets = mutateTargets(changed);
  if (targets.length === 0) {
    process.stdout.write("mutate: no src/ .ts line added or changed since origin/main, nothing to mutate.\n");
    return 0;
  }
  const status = stryker(["--mutate", targets.join(","), "--reporters", "clear-text,progress,json", ...args]);
  // a failed run leaves the last run's report behind
  if (status === 0) printSurvivors(changed);
  return status;
}

process.exitCode = mutate(process.argv.slice(2));
