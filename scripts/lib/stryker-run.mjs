// The Stryker arguments of `pnpm mutate` (ADR-0018) and what it reads back from a run (#168): every
// path writes the json report the survivors section reads, and the error log names a broken dry run.
import { mutateTargets } from "./changed-lines.mjs";
import { TEST_TIMEOUT_ENV } from "./test-timeout.mjs";

// stryker.log at error level holds the dry run's failed tests, without the stdout noise
const REPORTING = ["--reporters", "clear-text,progress,json", "--fileLogLevel", "error"];
/** The second run's per-mutant timeout: in #130, 60 s showed 9 of 13 Timeout mutants survived. */
export const RECHECK_TIMEOUT_MS = 60_000;

const WHOLE_FILE = [1, Number.POSITIVE_INFINITY];
// Stryker's `file:startLine[:startColumn]-endLine[:endColumn]`
const RANGE = /^(.+?):(\d+)(?::\d+)?-(\d+)(?::\d+)?$/;

/** Splits argv into its `--mutate`/`-m` values and the other arguments. */
function splitMutate(argv) {
  const specs = [];
  const rest = [];
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (arg.startsWith("--mutate=")) specs.push(arg.slice("--mutate=".length));
    else if (arg === "--mutate" || arg === "-m") specs.push(argv[++index] ?? "");
    else rest.push(arg);
  }
  return { specs, rest };
}

/** The lines named by `--mutate` values: the ranges they give, else the whole file. */
function namedLines(specs) {
  const lines = {};
  for (const spec of specs.flatMap((value) => value.split(",")).filter(Boolean)) {
    const range = RANGE.exec(spec);
    const file = range ? range[1] : spec;
    (lines[file] ??= []).push(range ? [Number(range[2]), Number(range[3])] : WHOLE_FILE);
  }
  return lines;
}

/** The first run for `pnpm mutate <argv>`: the named files, or else the branch's lines; null when there are none. */
export function strykerArgs(argv, branchLines) {
  const { specs } = splitMutate(argv);
  // named files were asked for whole, so the section covers all of them
  if (specs.length > 0) return { args: [...REPORTING, ...argv], lines: namedLines(specs) };
  const lines = branchLines();
  const targets = mutateTargets(lines);
  if (targets.length === 0) return null;
  return { args: ["--mutate", targets.join(","), ...REPORTING, ...argv], lines };
}

/** The second run: only the `targets` lines, with a long timeout, and argv's other arguments. */
export function recheckArgs(targets, argv) {
  return [
    ...splitMutate(argv).rest,
    "--mutate",
    targets.join(","),
    ...REPORTING,
    "--timeoutMS",
    String(RECHECK_TIMEOUT_MS),
  ];
}

const FAILED = "One or more tests failed in the initial test run:";
// Stryker writes each failed test's name after one tab, its failure message after two
const NAME = /^\t([^\t].*)$/;
const LOG_RECORD = /^\d\d:\d\d:\d\d \(\d+\) /;

/** The lines of the log's failed-tests block: each test's name and its failure message. */
function failedBlock(log) {
  const lines = log.split("\n");
  const start = lines.findIndex((line) => line.endsWith(FAILED));
  if (start === -1) return [];
  const end = lines.findIndex((line, index) => index > start && LOG_RECORD.test(line));
  return lines.slice(start + 1, end === -1 ? undefined : end);
}

const failedNames = (block) => block.map((line) => NAME.exec(line)?.[1]).filter((name) => name !== undefined);

/** The names of the tests that failed Stryker's dry run, from its log. */
export function failedTests(log) {
  return failedNames(failedBlock(log));
}

// what a loaded machine needs (#212): 60 s per test, and room for a dry run of the whole suite
const LOADED_TEST_TIMEOUT_MS = 60_000;
const LOADED_DRY_RUN_MINUTES = 30;
const DRY_RUN_FLAG = "--dryRunTimeoutMinutes";
// above one runnable process per core, the 5 s Vitest default times converter and e2e tests out
const MAX_LOAD_PER_CORE = 1;

/** On a loaded machine, the env and args that raise the test and dry-run timeouts, and the line saying so; else null. */
export function loadAware({ load, cpus, env, argv }) {
  // negated so that no CPU count (NaN) reads as an idle machine, not a loaded one
  if (!(load / cpus > MAX_LOAD_PER_CORE)) return null;
  const added = { env: {}, args: [], parts: [] };
  // a value the caller set already fits this machine, or was chosen on purpose
  if (env[TEST_TIMEOUT_ENV] === undefined) {
    added.env[TEST_TIMEOUT_ENV] = String(LOADED_TEST_TIMEOUT_MS);
    added.parts.push(`a ${LOADED_TEST_TIMEOUT_MS / 1000} s test timeout`);
  }
  if (!argv.some((arg) => arg === DRY_RUN_FLAG || arg.startsWith(`${DRY_RUN_FLAG}=`))) {
    added.args.push(DRY_RUN_FLAG, String(LOADED_DRY_RUN_MINUTES));
    added.parts.push(`a ${LOADED_DRY_RUN_MINUTES} min dry run`);
  }
  if (added.parts.length === 0) return null;
  const line = `mutate: load ${load.toFixed(1)} on ${cpus} cores, running with ${added.parts.join(" and ")}\n`;
  return { env: added.env, args: added.args, line };
}

const DRY_RUN_TIMED_OUT = "Initial test run timed out";
const TEST_TIMED_OUT = "Test timed out in";
const TIMEOUT_HINT =
  `likely machine load; re-run with ${TEST_TIMEOUT_ENV}=${LOADED_TEST_TIMEOUT_MS} and ` +
  `${DRY_RUN_FLAG} ${LOADED_DRY_RUN_MINUTES} (pnpm mutate sets both itself when the load per core is above ${MAX_LOAD_PER_CORE})`;

/** The line that explains a failed dry run instead of Stryker's stack: a timeout, the failed tests, or null. */
export function dryRunReport(log, stderr) {
  if (log.includes(DRY_RUN_TIMED_OUT) || stderr.includes(DRY_RUN_TIMED_OUT)) {
    return `mutate: the dry run timed out, no mutant ran: ${TIMEOUT_HINT}\n`;
  }
  const block = failedBlock(log);
  const failed = failedNames(block);
  if (failed.length === 0) return null;
  const hint = block.some((line) => line.includes(TEST_TIMED_OUT)) ? `; a test timed out: ${TIMEOUT_HINT}` : "";
  return `mutate: the dry run failed, no mutant ran; failed test(s): ${failed.join("; ")}${hint}\n`;
}
