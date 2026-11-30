// `pnpm mutate`: mutation testing of the src/ and scripts/lib/ lines this branch changes against main
// (ADR-0018, ADR-0032). Report only: the exit code is 0 whatever the score. It ends with the surviving
// mutants on the changed lines, the ones to kill or explain, printed once and also written to
// reports/mutation/survivors.txt; the last line names that file (#253). A moved file counts only its
// edited lines. `pnpm mutate --mutate <files>` mutates other files and ends with the same section;
// further arguments go to `stryker run`. Runs are fresh; a Timeout mutant is re-run with a long
// timeout, and the first run's list is then one line. On a loaded machine both runs get a longer
// test and dry-run timeout (#212).
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { cpus, loadavg } from "node:os";
import { dirname } from "node:path";
import { MUTATED_DIRS, branchLines, recheckedSurvivors, recheckTargets, survivorsOn } from "./lib/changed-lines.mjs";
import { RECHECK_TIMEOUT_MS, dryRunReport, loadAware, recheckArgs, strykerArgs } from "./lib/stryker-run.mjs";
import { SURVIVORS_FILE, recheckLine, survivorReport } from "./lib/survivor-report.mjs";

const REPORT = "reports/mutation/mutation.json";
const LOG = "stryker.log";
const BUFFER = 64 * 1024 * 1024;

const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: BUFFER });

/** The src/ .ts and scripts/lib/ .mjs lines that differ from where the branch left main: committed, uncommitted, untracked. */
function changedSources() {
  const base = git("merge-base", "origin/main", "HEAD").trim();
  const diff = git("diff", "-U0", "-M", "--no-color", base, "--", ...MUTATED_DIRS);
  const untracked = git("ls-files", "-z", "--others", "--exclude-standard", "--", ...MUTATED_DIRS)
    .split("\0")
    .filter(Boolean);
  const counts = untracked.map((file) => [file, readFileSync(file, "utf8").split("\n").length]);
  return branchLines(diff, Object.fromEntries(counts));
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

/** Prints the final survivor list and writes it to SURVIVORS_FILE. */
function writeSurvivors(survivors, recheck) {
  const { stdout, file } = survivorReport(survivors, recheck);
  mkdirSync(dirname(SURVIVORS_FILE), { recursive: true });
  writeFileSync(SURVIVORS_FILE, file);
  process.stdout.write(stdout);
}

function mutate(argv) {
  // a list on disk is this run's or none: a stale one would pass for it
  rmSync(SURVIVORS_FILE, { force: true });
  const run = strykerArgs(argv, changedSources);
  if (run === null) {
    process.stdout.write(
      "mutate: no src/ .ts or scripts/lib/ .mjs line added or changed since origin/main, nothing to mutate.\n",
    );
    return 0;
  }
  const loaded = loadAware({ load: loadavg()[0], cpus: cpus().length, env: process.env, argv });
  if (loaded) process.stdout.write(loaded.line);
  const extra = loaded ?? { env: {}, args: [] };
  const status = stryker([...run.args, ...extra.args], extra.env);
  if (status !== 0) return status;
  const first = readSurvivors(run.lines);
  const targets = recheckTargets(first);
  if (targets.length === 0) {
    writeSurvivors(first, "none");
    return 0;
  }
  process.stdout.write(recheckLine(first, targets, RECHECK_TIMEOUT_MS / 1000));
  const recheckStatus = stryker([...recheckArgs(targets, argv), ...extra.args], extra.env);
  if (recheckStatus !== 0) {
    writeSurvivors(first, "failed");
    return recheckStatus;
  }
  writeSurvivors(recheckedSurvivors(first, readSurvivors(run.lines)), "done");
  return 0;
}

process.exitCode = mutate(process.argv.slice(2));
