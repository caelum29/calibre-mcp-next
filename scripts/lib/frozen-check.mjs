// Frozen RED tests (ADR-0014, #100): a RED commit, `test(<scope>): failing test for #<n>`, writes the
// test as the spec before the code. Each line it adds to a test file must still be in that file at
// HEAD, unless the PR body's Frozen-test exception section names the file, says why and holds Artem's
// approval of it with their kind of change (#345, #600), or in a `delegated` ticket one by delegation
// (ADR-0068). The pre-commit hook checks the staged index the
// same way, before the edit lands (#247).
import { spawnSync } from "node:child_process";
import { delegationRefusal, isDelegatedApproval, isDelegatedKind4 } from "./delegation.mjs";
import {
  APPROVAL_FORM,
  approved,
  approvedByArtem,
  FROZEN_EXCEPTION,
  itemsNaming,
  KIND_ADVICE,
  named,
  pendingExceptions,
  proseOf,
  sectionLines,
  sectionListItems,
  TEST_FILE,
} from "./pr-body-check.mjs";

// the pre-commit hook reads which staged files are tests from here
export { TEST_FILE };

const RED = /^test(?:\([^)]*\))?: failing test for #\d+\b/;
const HUNK = /^@@ -\S+ \+(\d+)(?:,(\d+))? @@/;
const BASELINE_DIR = "test/eval/retrieval/baseline/";
const BASELINE_REFREEZE = /^##[ \t]+Baseline re-freeze\b.*$/im;
// `none` is how the other sections say that there is nothing to say, so it is no reason
const NO_REASON = /^(?:[-*][ \t]+)?none\.?$/i;
/** The PR body section that explains a changed RED line, as the reports quote it. */
export const HEADING = '"## Frozen-test exception"';
const FIX = `Restore it, or ask Artem and add a ${HEADING} section to the PR body that names each file, why, and his approval with the kind of change (ADR-0014).`;
// #34 added a name to a RED commit's import line; a second import line leaves the RED one intact
const IMPORT_HINT =
  "  an import line: leave it as it is and put the new name on a second import line from the same module";

// what the RED lines must still be in: HEAD for the CLI and CI, the staged index for the pre-commit
// hook, each with its own verdict on a missing line and its own report line for one
const TARGETS = {
  HEAD: {
    diff: (sha) => [sha, "HEAD"],
    show: (path) => `HEAD:${path}`,
    where: "at HEAD",
    verdict: (missing, total, options) => verdict(missing, total, options),
    line: (entry) => missingLine(entry),
  },
  index: {
    diff: (sha) => ["--cached", sha],
    show: (path) => `:${path}`,
    where: "in the staged files",
    verdict: (missing, total, { excepted }) => stagedVerdict(missing, total, excepted),
    line: (entry) => withImportHint(entry),
  },
};

// re-indentation is not a change; splitting or joining lines is
const normalise = (line) => line.trim().replaceAll(/\s+/g, " ");

// marks an error thrown for a failed git command (a bad ref, no repository), told apart from a bug
const GIT_FAILED = Symbol("git failed");

/** Whether `error` is a failed git command of gitIn. */
export const isGitFailure = (error) => error[GIT_FAILED] === true;

/** Runs git in `cwd`; a failed call names the command and git's own message, for a CLI to print. */
export function gitIn(cwd) {
  return (...args) => {
    const run = spawnSync("git", ["-c", "core.quotePath=false", ...args], {
      cwd,
      encoding: "utf8",
      maxBuffer: 256 * 1024 * 1024,
    });
    if (run.status !== 0) {
      throw Object.assign(new Error(`git ${args.join(" ")} failed: ${run.stderr.trim()}`), { [GIT_FAILED]: true });
    }
    return run.stdout;
  };
}

/** The branch's RED commits since `base`, oldest first. */
function redCommits(git, base) {
  return git("log", "--reverse", "--no-merges", "--format=%H%x00%s", `${base}..HEAD`)
    .split("\n")
    .map((entry) => entry.split("\0"))
    .filter(([, subject]) => RED.test(subject ?? ""))
    .map(([sha]) => sha);
}

/**
 * The lines a `git show -U0` diff adds to test files, with their line numbers on the new side. Inside
 * a hunk its added-line count says where it ends, so an added line that reads `++ b/x` (shown as
 * `+++ b/x`) is not taken for the next file's header; removed lines start with `-` and never are.
 */
export function addedLines(diff) {
  const added = [];
  const hunk = { file: "", left: 0, line: 0 };
  for (const text of diff.split("\n")) {
    if (hunk.left > 0 && text.startsWith("+")) {
      hunk.left -= 1;
      const normalised = normalise(text.slice(1));
      if (normalised !== "" && TEST_FILE.test(hunk.file)) {
        added.push({ file: hunk.file, line: hunk.line, text: normalised });
      }
      hunk.line += 1;
    } else if (text.startsWith("+++ b/")) {
      hunk.file = text.slice("+++ b/".length);
    } else {
      const header = HUNK.exec(text);
      if (header) Object.assign(hunk, { line: Number(header[1]), left: Number(header[2] ?? 1) });
    }
  }
  return added;
}

/** The new path of each file of commit `sha` that git sees as renamed by the target. */
function renamesSince(git, sha, target) {
  const fields = git("diff", "-M", "--name-status", "-z", ...target.diff(sha)).split("\0");
  const renames = new Map();
  // -z gives a status, then two paths for a rename or copy and one for the rest
  for (let at = 0; at < fields.length - 1; at += /^[RC]/.test(fields[at]) ? 3 : 2) {
    if (fields[at].startsWith("R")) renames.set(fields[at + 1], fields[at + 2]);
  }
  return renames;
}

/** Each RED line, under the path its file has in the target; `file` is its path in the RED commit. */
function frozenLines(git, shas, target) {
  return shas.flatMap((sha) => {
    const renames = renamesSince(git, sha, target);
    return addedLines(git("show", "--format=", "-U0", "--no-color", "-M", sha)).map(({ file, line, text }) => ({
      path: renames.get(file) ?? file,
      file,
      line,
      text,
      sha: sha.slice(0, 7),
    }));
  });
}

/** The RED lines no longer in the target; equal lines count one each, so one of two copies can go missing. */
function missingLines(git, frozen, target) {
  // per file, how many copies of each line the target still has; each RED line takes one
  const pools = new Map();
  return frozen.filter(({ path, text }) => {
    if (!pools.has(path)) pools.set(path, countLines(targetText(git, path, target)));
    const pool = pools.get(path);
    const left = pool.get(text) ?? 0;
    pool.set(text, left - 1);
    return left <= 0;
  });
}

// a file deleted by the target (and not renamed) has no text there, so all its RED lines are missing
function targetText(git, path, target) {
  try {
    return git("show", target.show(path));
  } catch (error) {
    if (!isGitFailure(error)) throw error;
    return "";
  }
}

function countLines(text) {
  const counts = new Map();
  for (const line of text.split("\n").map(normalise)) counts.set(line, (counts.get(line) ?? 0) + 1);
  return counts;
}

const exceptionItems = (prose) => sectionListItems(prose, FROZEN_EXCEPTION);

/** Whether `body` holds an approval by delegation, so the labels of the issues it closes are needed. */
export const holdsDelegatedApproval = (body) =>
  exceptionItems(proseOf(body)).some(({ unquoted }) => isDelegatedApproval(unquoted));

// `it.skip` and `it["skip"]`, as text: the CI job has no parser. A false match costs Artem one question
const TURNED_OFF = /\.\s*(?:skip|only|todo)\b|\[\s*["'`](?:skip|only|todo)["'`]\s*\]/;

/** The first line the branch adds to the test file `path` that turns a test off, if any. */
function turnedOff(path, { git, base }) {
  const diff = git("diff", "-U0", "-M", "--no-color", "--no-ext-diff", `${base}...HEAD`);
  return addedLines(diff).find(({ file, text }) => file === path && TURNED_OFF.test(text))?.text;
}

/** Why the approvals by delegation in `naming`, the items that name `path`, do not count, if they do not. */
function delegatedRefusal(path, naming, options) {
  const some = (test) => naming.some(({ unquoted }) => test(unquoted));
  if (some(isDelegatedKind4)) return "only Artem approves kind 4, a changed meaning of the acceptance criterion";
  if (options.closed === undefined || !some(isDelegatedApproval) || some(approvedByArtem)) return undefined;
  const refusal = delegationRefusal(options.closed);
  if (refusal !== undefined) return refusal;
  const line = turnedOff(path, options);
  return line && `only Artem approves a test turned off, and the branch adds \`${line}\``;
}

/** What the exception section lacks for the changed `files`, or undefined when it names and approves each. */
function exceptionProblem(prose, files, options) {
  const lines = sectionLines(prose, FROZEN_EXCEPTION);
  const section = lines.join("\n");
  const unnamed = files.filter((path) => !named(section, path, files));
  if (unnamed.length > 0) return `does not name ${unnamed.join(", ")}: name each changed file and why`;
  const items = exceptionItems(prose);
  // a pending line anywhere in the body holds its file, also outside the section the approvals are read in
  const pending = pendingExceptions(prose).join("\n");
  const delegated = options.closed !== undefined && delegationRefusal(options.closed) === undefined;
  const refusals = new Map(
    files
      .map((path) => [path, delegatedRefusal(path, itemsNaming(items, path, files), options)])
      .filter(([, refusal]) => refusal !== undefined),
  );
  const unapproved = files.filter(
    (path) => refusals.has(path) || !approved(items, { path, files }, delegated) || named(pending, path, files),
  );
  if (unapproved.length === 0) return undefined;
  const reasons = [...refusals].map(
    ([path, refusal]) => ` The approval by delegation of ${path} does not count: ${refusal}.`,
  );
  return `has no approval with a kind for ${unapproved.join(", ")}: ask Artem and write ${APPROVAL_FORM} into the list item that names each file. ${KIND_ADVICE}${reasons.join("")}`;
}

// a section that names each changed file makes the reviewer see which tests moved, and read why
function verdict(missing, total, options) {
  const counted = `${missing.length} of ${total} RED test lines changed or removed`;
  const prose = proseOf(options.body ?? "");
  if (sectionLines(prose, FROZEN_EXCEPTION).length === 0) return { code: 1, summary: `${counted}. ${FIX}` };
  const problem = exceptionProblem(prose, [...new Set(missing.map(({ path }) => path))], options);
  if (problem !== undefined) return { code: 1, summary: `the PR body's ${HEADING} section ${problem}` };
  return { code: 0, summary: `${counted}, excepted by the PR body's ${HEADING} section` };
}

/**
 * Checks that each line a RED commit since `base` added to a test file is still in that file at HEAD,
 * or in the staged index when `against` is `"index"`. `closed` are the issues `body` closes, as closedIssues
 * gives them: without them no approval by delegation counts. At HEAD it also fails a changed Baseline file
 * that `body` gives no reason for; the hook has no body, so it leaves Baselines to the PR.
 */
export function frozenCheck({ cwd, base, body, against = "HEAD", excepted = [], closed }) {
  try {
    const git = gitIn(cwd);
    const target = against === "index" ? TARGETS.index : TARGETS.HEAD;
    const red = check(git, base, { target, body, excepted, closed });
    return target === TARGETS.index ? red : withBaselines(red, changedBaselines(git, base), body);
  } catch (error) {
    if (!isGitFailure(error)) throw error;
    return { code: 2, report: `frozen-check: ${error.message}` };
  }
}

// the hook's verdict: a changed RED line passes only in a file the committer named as excepted
function stagedVerdict(missing, total, excepted) {
  const counted = `${missing.length} of ${total} RED test lines changed or removed`;
  if (missing.some(({ path }) => !excepted.includes(path))) {
    return { code: 1, summary: `${counted} in the staged files` };
  }
  const files = [...new Set(missing.map(({ path }) => path))].join(", ");
  return { code: 0, summary: `${counted}, all in excepted files: ${files}` };
}

/** The Baseline files the branch added, changed or removed since it left `base`. */
const changedBaselines = (git, base) =>
  git("diff", "--name-only", "--no-renames", `${base}...HEAD`, "--", BASELINE_DIR).split("\n").filter(Boolean);

/** `result` with the branch's changed Baseline files, which fail it when the body gives no reason for them. */
function withBaselines(result, files, body) {
  if (files.length === 0) return result;
  const counted = `${files.length} Baseline file${files.length === 1 ? "" : "s"} changed`;
  const section = sectionLines(proseOf(body ?? ""), BASELINE_REFREEZE);
  const hasReason = section.some((line) => !NO_REASON.test(line.trim()));
  const lines = hasReason
    ? [`frozen-check: ${counted}, explained by the PR body's "## Baseline re-freeze" section`]
    : [
        ...files,
        `frozen-check: ${counted}. Add a "## Baseline re-freeze" section to the PR body with the reason (ADR-0057).`,
      ];
  return { code: hasReason ? result.code : 1, report: [result.report, ...lines].join("\n") };
}

const lineId = ({ sha, file, line }) => `${sha}:${file}:${line}`;

/**
 * The branch's RED lines since `base`, and of them `taken`: those the staged files no longer have but HEAD
 * still does, so what the next commit would change.
 */
export function stagedRedLines(git, base) {
  const shas = redCommits(git, base);
  const atHead = missingLines(git, frozenLines(git, shas, TARGETS.HEAD), TARGETS.HEAD);
  const before = new Set(atHead.map(lineId));
  const frozen = frozenLines(git, shas, TARGETS.index);
  const taken = missingLines(git, frozen, TARGETS.index).filter((entry) => !before.has(lineId(entry)));
  return { frozen, taken };
}

/** The report's line for a missing RED line. */
export function missingLine({ path, line, sha, text }) {
  return `${path}:${line} (RED ${sha})  ${text}`;
}

// the hook's report line names the second-import-line fix, where the committer can still apply it
function withImportHint(entry) {
  return entry.text.startsWith("import ") ? `${missingLine(entry)}\n${IMPORT_HINT}` : missingLine(entry);
}

// `options` holds the target, and the PR body with the issues it closes (HEAD) or the excepted files (index)
// its verdict reads
function check(git, base, options) {
  const shas = redCommits(git, base);
  if (shas.length === 0) {
    const notice = `no RED commit (\`test(<scope>): failing test for #<n>\`) on this branch since ${base}, nothing is frozen`;
    return { code: 0, report: `frozen-check: ${notice}` };
  }
  const { target } = options;
  const frozen = frozenLines(git, shas, target);
  const missing = missingLines(git, frozen, target);
  if (missing.length === 0) {
    const commits = `${shas.length} RED commit${shas.length === 1 ? "" : "s"}`;
    return { code: 0, report: `frozen-check: all ${frozen.length} RED test lines from ${commits} are ${target.where}` };
  }
  const { code, summary } = target.verdict(missing, frozen.length, { ...options, git, base });
  const lines = missing.map((entry) => target.line(entry));
  return { code, report: [...lines, `frozen-check: ${summary}`].join("\n") };
}
