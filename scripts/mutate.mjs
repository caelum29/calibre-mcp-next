// `pnpm mutate`: mutation testing of the src/ lines this branch changes against main (ADR-0018).
// Report only: the exit code is 0 whatever the score. It ends with the surviving mutants on the
// changed lines, the ones to kill or explain. A moved file counts only its edited lines (retro 6).
// `pnpm mutate --mutate <files>` mutates other files (whole, or the `file:start-end` ranges given)
// and ends with the same section; further arguments go to `stryker run`. Every run is fresh: no
// incremental reuse. A Timeout mutant on those lines is re-run with a 60 s timeout before it counts.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { changedLines, recheckedSurvivors, recheckTargets, survivorsOn } from "./lib/changed-lines.mjs";
import { failedTests, recheckArgs, strykerArgs } from "./lib/stryker-run.mjs";

const REPORT = "reports/mutation/mutation.json";
const LOG = "stryker.log";
const BUFFER = 64 * 1024 * 1024;

const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: BUFFER });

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

/** Runs `stryker run`; when its dry run fails, names the failed tests instead of Stryker's stack. */
function stryker(args) {
  // a failed run must not leave the last run's report or log behind
  rmSync(REPORT, { force: true });
  rmSync(LOG, { force: true });
  const run = spawnSync("stryker", ["run", ...args], { stdio: ["inherit", "inherit", "pipe"], maxBuffer: BUFFER });
  if (run.error) {
    process.stderr.write(`mutate: cannot start stryker (run it as \`pnpm mutate\`): ${run.error.message}\n`);
    return 1;
  }
  const failed = run.status === 0 || !existsSync(LOG) ? [] : failedTests(readFileSync(LOG, "utf8"));
  if (failed.length === 0) process.stderr.write(run.stderr);
  else process.stderr.write(`mutate: the dry run failed, no mutant ran; failed test(s): ${failed.join("; ")}\n`);
  return run.status ?? 1;
}

const survivors = (lines) => survivorsOn(JSON.parse(readFileSync(REPORT, "utf8")), lines);

function printSurvivors(list, heading, timeout) {
  const lines = list.map(
    (s) =>
      `  ${s.file}:${s.line}:${s.column} ${s.status === "Timeout" ? timeout : s.status} ${s.mutator} → ${s.replacement ?? ""}`,
  );
  process.stdout.write(`\nmutate: ${list.length} survivor(s) on changed lines${heading}\n${lines.join("\n")}\n`);
}

function mutate(argv) {
  const run = strykerArgs(argv, changedSources);
  if (run === null) {
    process.stdout.write("mutate: no src/ .ts line added or changed since origin/main, nothing to mutate.\n");
    return 0;
  }
  const status = stryker(run.args);
  if (status !== 0) return status;
  const first = survivors(run.lines);
  printSurvivors(first, "", "Timeout (unverified)");
  const targets = recheckTargets(first);
  if (targets.length === 0) return 0;
  process.stdout.write(`\nmutate: re-running ${targets.length} line(s) with a Timeout mutant, --timeoutMS 60000\n`);
  const again = stryker(recheckArgs(targets, argv));
  if (again !== 0) {
    process.stdout.write("mutate: the re-run failed; the Timeout mutants above stay unverified.\n");
    return again;
  }
  printSurvivors(recheckedSurvivors(first, survivors(run.lines)), ", after the Timeout re-run", "Timeout");
  return 0;
}

process.exitCode = mutate(process.argv.slice(2));
