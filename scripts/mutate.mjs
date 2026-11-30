// `pnpm mutate`: mutation testing of the src/ lines this branch changes against main (ADR-0018).
// Report only: the exit code is 0 whatever the score. It ends with the surviving mutants on the
// changed lines, the ones to kill or explain. A moved file counts only its edited lines (retro 6).
// `pnpm mutate --mutate <files>` mutates other files and ends with the same section; further
// arguments go to `stryker run`. Runs are fresh; a Timeout mutant is re-run with a long timeout.
// On a loaded machine both runs get a longer test and dry-run timeout (#212).
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { cpus, loadavg } from "node:os";
import { changedLines, recheckedSurvivors, recheckTargets, survivorsOn } from "./lib/changed-lines.mjs";
import { RECHECK_TIMEOUT_MS, dryRunReport, loadAware, recheckArgs, strykerArgs } from "./lib/stryker-run.mjs";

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

/** Runs `stryker run`; when its dry run fails, names a timeout or the failed tests instead of Stryker's stack. */
function stryker(args, env) {
  // a failed run must not leave the last run's report or log behind
  rmSync(REPORT, { force: true });
  rmSync(LOG, { force: true });
  const run = spawnSync("stryker", ["run", ...args], {
    stdio: ["inherit", "inherit", "pipe"],
    maxBuffer: BUFFER,
    env: { ...process.env, ...env },
  });
  if (run.error) {
    process.stderr.write(`mutate: cannot start stryker (run it as \`pnpm mutate\`): ${run.error.message}\n`);
    return 1;
  }
  const log = existsSync(LOG) ? readFileSync(LOG, "utf8") : "";
  const report = run.status === 0 ? null : dryRunReport(log, run.stderr.toString());
  process.stderr.write(report ?? run.stderr);
  return run.status ?? 1;
}

const readSurvivors = (lines) => survivorsOn(JSON.parse(readFileSync(REPORT, "utf8")), lines);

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
  const loaded = loadAware({ load: loadavg()[0], cpus: cpus().length, env: process.env, argv });
  if (loaded) process.stdout.write(loaded.line);
  const extra = loaded ?? { env: {}, args: [] };
  const status = stryker([...run.args, ...extra.args], extra.env);
  if (status !== 0) return status;
  const first = readSurvivors(run.lines);
  printSurvivors(first, "", "Timeout (unverified)");
  const targets = recheckTargets(first);
  if (targets.length === 0) return 0;
  const seconds = RECHECK_TIMEOUT_MS / 1000;
  process.stdout.write(
    `\nmutate: re-running ${targets.length} line(s) with a Timeout mutant at a ${seconds} s timeout\n`,
  );
  const recheck = stryker([...recheckArgs(targets, argv), ...extra.args], extra.env);
  if (recheck !== 0) {
    process.stdout.write("mutate: the re-run failed; the Timeout mutants above stay unverified.\n");
    return recheck;
  }
  printSurvivors(recheckedSurvivors(first, readSurvivors(run.lines)), ", after the Timeout re-run", "Timeout");
  return 0;
}

process.exitCode = mutate(process.argv.slice(2));
