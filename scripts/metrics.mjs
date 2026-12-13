// `pnpm metrics` (#541): escaped defects (SZZ) and Deviations per merged PR from the repository's own
// history. A report, never a gate: it exits 0 whatever the numbers, and non-zero only when it cannot run.
import { execFileSync } from "node:child_process";
import { parseArgs } from "node:util";
import { addBlame, analyze, changedRanges, classifySubject, deviationsByWeek } from "./lib/szz.mjs";
import { LIMITS, markdownReport } from "./lib/szz-report.mjs";

const USAGE = "usage: pnpm metrics [--since <date>] [--ref <ref>] [--json]";
const BUFFER = 64 * 1024 * 1024;
const PAGE = 100;

const run = (command, args) => execFileSync(command, args, { encoding: "utf8", maxBuffer: BUFFER });
const git = (...args) => run("git", ["-c", "core.quotePath=false", ...args]);

/** The first-parent commits of `ref`, newest first, each with the src/ paths it changes. */
function history(ref) {
  const format = "--format=%x1e%H%x1f%cI%x1f%s";
  const log = git(
    "log",
    "--first-parent",
    "--diff-merges=first-parent",
    "--no-renames",
    "--name-only",
    format,
    ref,
    "--",
  );
  return log
    .split("\u001E")
    .slice(1)
    .map((record) => {
      const [head, ...paths] = record.split("\n");
      const [sha, date, subject] = head.split("\u001F");
      return { sha, date, subject, files: paths.filter((path) => path.startsWith("src/")) };
    });
}

/** How many of the src/ lines this fix deletes or changes each commit wrote. */
function blameOf({ sha, files }) {
  if (files.length === 0) return {};
  const parent = `${sha}^`;
  // the user's diff settings must not move a hunk or rename a path
  const plain = ["-U0", "--inter-hunk-context=0", "--no-renames", "--no-ext-diff", "--no-textconv", "--no-color"];
  const diff = git("diff", ...plain, "--src-prefix=a/", "--dst-prefix=b/", parent, sha, "--", "src");
  const counts = {};
  for (const { file, start, count } of changedRanges(diff)) {
    addBlame(
      counts,
      git("blame", "--first-parent", "--line-porcelain", "-L", `${start},+${count}`, parent, "--", file),
    );
  }
  return counts;
}

/** The body of every merged PR by its number. Paged by hand: `gh --paginate` can stop after the first page. */
function mergedBodies() {
  const bodies = new Map();
  for (let page = 1; ; page++) {
    const path = `repos/{owner}/{repo}/pulls?state=closed&per_page=${PAGE}&page=${page}`;
    const pulls = JSON.parse(run("gh", ["api", path]));
    for (const pull of pulls) if (pull.merged_at !== null) bodies.set(pull.number, pull.body ?? "");
    if (pulls.length < PAGE) return bodies;
  }
}

function options() {
  const { values } = parseArgs({
    options: { since: { type: "string" }, ref: { type: "string" }, json: { type: "boolean" } },
  });
  const since = values.since === undefined ? undefined : new Date(values.since);
  if (since !== undefined && Number.isNaN(since.getTime())) throw new TypeError(`not a date: ${values.since}`);
  return { since, ref: values.ref ?? "origin/main", json: values.json === true };
}

/** Ends with `message` on stderr and no report. */
function refuse(message) {
  process.stderr.write(`metrics: ${message}\n`);
  process.exitCode = 2;
}

function main() {
  let wanted;
  try {
    wanted = options();
  } catch (error) {
    return refuse(`${error.message}\n${USAGE}`);
  }
  // blame in a shallow clone stops at the cut and names a wrong origin without a word
  if (git("rev-parse", "--is-shallow-repository").trim() === "true") {
    return refuse("this clone is shallow, so blame would name wrong origins. Run `git fetch --unshallow`, then again.");
  }
  const { since, ref, json } = wanted;
  const commits = history(ref);
  const fixes = commits.filter((commit) => classifySubject(commit.subject).type === "fix");
  const blames = Object.fromEntries(fixes.map((fix) => [fix.sha, blameOf(fix)]));
  const from = since === undefined ? "all commits" : `commits since ${since.toISOString().slice(0, 10)}`;
  const range = `\`${ref}\` at \`${commits[0].sha.slice(0, 8)}\`, ${from}`;
  const report = {
    range,
    limits: LIMITS,
    ...analyze({ commits, blames, since }),
    deviations: deviationsByWeek({ commits, bodies: mergedBodies(), since }),
  };
  process.stdout.write(json ? `${JSON.stringify(report, null, 2)}\n` : markdownReport(report));
}

main();
