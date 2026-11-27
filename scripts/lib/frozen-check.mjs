// Frozen RED tests (ADR-0014, #100): a RED commit, `test(<scope>): failing test for #<n>`, writes the
// test as the spec before the code. Each line it adds to a test file must still be in that file at
// HEAD, unless the PR body's Frozen-test exception section names the file and says why.
import { spawnSync } from "node:child_process";
import { basename } from "node:path";

const RED = /^test(?:\([^)]*\))?: failing test for #\d+\b/;
const TEST_FILE = /\.(?:test|contract)\.[cm]?[jt]sx?$/;
const HUNK = /^@@ -\S+ \+(\d+)(?:,(\d+))? @@/;
const HEADING = '"## Frozen-test exception"';
const SECTION = /^##\s+Frozen-test exception\b/i;
const FIX = `Restore it, or add a ${HEADING} section to the PR body that names each file and why (ADR-0014).`;

// re-indentation is not a change; splitting or joining lines is
const normalise = (line) => line.trim().replaceAll(/\s+/g, " ");

// marks an error thrown for a failed git command (a bad ref, no repository), told apart from a bug
const GIT_FAILED = Symbol("git failed");

// a failed git call names the command and git's own message, for the CLI to print
function gitIn(cwd) {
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
function addedLines(diff) {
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

/** The new path of each file of commit `sha` that git sees as renamed by HEAD. */
function renamesSince(git, sha) {
  const fields = git("diff", "-M", "--name-status", "-z", sha, "HEAD").split("\0");
  const renames = new Map();
  // -z gives a status, then two paths for a rename or copy and one for the rest
  for (let at = 0; at < fields.length - 1; at += /^[RC]/.test(fields[at]) ? 3 : 2) {
    if (fields[at].startsWith("R")) renames.set(fields[at + 1], fields[at + 2]);
  }
  return renames;
}

/** Each RED line, under the path its file has at HEAD. */
function frozenLines(git, shas) {
  return shas.flatMap((sha) => {
    const renames = renamesSince(git, sha);
    return addedLines(git("show", "--format=", "-U0", "--no-color", "-M", sha)).map(({ file, line, text }) => ({
      path: renames.get(file) ?? file,
      line,
      text,
      sha: sha.slice(0, 7),
    }));
  });
}

/** The RED lines no longer at HEAD; equal lines count one each, so one of two copies can go missing. */
function missingLines(git, frozen) {
  // per file, how many copies of each line HEAD still has; each RED line takes one
  const pools = new Map();
  return frozen.filter(({ path, text }) => {
    if (!pools.has(path)) pools.set(path, countLines(headText(git, path)));
    const pool = pools.get(path);
    const left = pool.get(text) ?? 0;
    pool.set(text, left - 1);
    return left <= 0;
  });
}

// a file deleted by HEAD (and not renamed) has no text there, so all its RED lines are missing
function headText(git, path) {
  try {
    return git("show", `HEAD:${path}`);
  } catch (error) {
    if (error[GIT_FAILED] !== true) throw error;
    return "";
  }
}

function countLines(text) {
  const counts = new Map();
  for (const line of text.split("\n").map(normalise)) counts.set(line, (counts.get(line) ?? 0) + 1);
  return counts;
}

/** The text of the PR body's Frozen-test exception section, up to the next heading of level 1 or 2. */
function exceptionSection(body) {
  const lines = (body ?? "").split(/\r?\n/);
  const start = lines.findIndex((line) => SECTION.test(line));
  if (start === -1) return "";
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => /^#{1,2}\s/.test(line));
  return (end === -1 ? rest : rest.slice(0, end)).join("\n").trim();
}

// a bare file name is enough while no other changed file shares it
function named(section, path, files) {
  const name = basename(path);
  const unique = files.filter((other) => basename(other) === name).length === 1;
  return section.includes(path) || (unique && section.includes(name));
}

// a section that names each changed file makes the reviewer see which tests moved, and read why
function verdict(missing, total, body) {
  const counted = `${missing.length} of ${total} RED test lines changed or removed`;
  const section = exceptionSection(body);
  if (section === "") return { code: 1, summary: `${counted}. ${FIX}` };
  const files = [...new Set(missing.map(({ path }) => path))];
  const unnamed = files.filter((path) => !named(section, path, files));
  if (unnamed.length > 0) {
    const names = unnamed.join(", ");
    return {
      code: 1,
      summary: `the PR body's ${HEADING} section does not name ${names}: name each changed file and why`,
    };
  }
  return { code: 0, summary: `${counted}, excepted by the PR body's ${HEADING} section` };
}

/** Checks that each line a RED commit since `base` added to a test file is still in that file at HEAD. */
export function frozenCheck({ cwd, base, body }) {
  try {
    return check(gitIn(cwd), base, body);
  } catch (error) {
    if (error[GIT_FAILED] !== true) throw error;
    return { code: 2, report: `frozen-check: ${error.message}` };
  }
}

function check(git, base, body) {
  const shas = redCommits(git, base);
  if (shas.length === 0) {
    const notice = `no RED commit (\`test(<scope>): failing test for #<n>\`) on this branch since ${base}, nothing is frozen`;
    return { code: 0, report: `frozen-check: ${notice}` };
  }
  const frozen = frozenLines(git, shas);
  const missing = missingLines(git, frozen);
  if (missing.length === 0) {
    const commits = `${shas.length} RED commit${shas.length === 1 ? "" : "s"}`;
    return { code: 0, report: `frozen-check: all ${frozen.length} RED test lines from ${commits} are at HEAD` };
  }
  const { code, summary } = verdict(missing, frozen.length, body);
  const lines = missing.map(({ path, line, sha, text }) => `${path}:${line} (RED ${sha})  ${text}`);
  return { code, report: [...lines, `frozen-check: ${summary}`].join("\n") };
}
