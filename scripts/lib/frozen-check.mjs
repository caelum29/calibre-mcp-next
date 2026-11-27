// Frozen RED tests (ADR-0014, #100): a RED commit, `test(<scope>): failing test for #<n>`, writes the
// test as the spec before the code. Each line it adds to a test file must still be in that file at
// HEAD, unless the PR body's Frozen-test exception section names the file and says why.
import { spawnSync } from "node:child_process";
import { basename } from "node:path";

const RED = /^test(?:\([^)]*\))?: failing test for #\d+\b/;
const TEST_FILE = /\.(?:test|contract)\.[cm]?[jt]sx?$/;
const HUNK = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;
const HEADING = '"## Frozen-test exception"';
const SECTION = /^##\s+Frozen-test exception\b/i;
const FIX = `Restore it, or add a ${HEADING} section to the PR body that names each file and why (ADR-0014).`;

// re-indentation is not a change; splitting or joining lines is
const normalise = (line) => line.trim().replaceAll(/\s+/g, " ");

// a failed git call names the command and git's own message, for the CLI to print
function gitIn(cwd) {
  return (...args) => {
    const run = spawnSync("git", ["-c", "core.quotePath=false", ...args], {
      cwd,
      encoding: "utf8",
      maxBuffer: 256 * 1024 * 1024,
    });
    if (run.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${run.stderr.trim()}`);
    return run.stdout;
  };
}

/** The branch's RED commits since `base`, oldest first. */
function redCommits(git, base) {
  return git("log", "--reverse", "--no-merges", "--format=%H%x00%s", `${base}..HEAD`)
    .split("\n")
    .filter(Boolean)
    .map((entry) => entry.split("\0"))
    .filter(([, subject]) => RED.test(subject))
    .map(([sha]) => sha);
}

/** The lines a `git show -U0` diff adds to test files, with their line numbers on the new side. */
function addedLines(diff) {
  const added = [];
  let file;
  let hunk = { old: 0, new: 0, line: 0 };
  for (const text of diff.split("\n")) {
    if (hunk.old > 0 || hunk.new > 0) {
      hunkLine(hunk, text, (line) => TEST_FILE.test(file ?? "") && added.push({ file, ...line }));
    } else if (text.startsWith("+++ ")) {
      file = text === "+++ /dev/null" ? undefined : text.slice("+++ b/".length).replace(/\t$/, "");
    } else {
      const header = HUNK.exec(text);
      if (header) hunk = { old: Number(header[1] ?? 1), new: Number(header[3] ?? 1), line: Number(header[2]) };
    }
  }
  return added;
}

// with -U0 a hunk holds only removed and added lines; the counts say where it ends
function hunkLine(hunk, text, add) {
  if (text.startsWith("-")) hunk.old -= 1;
  if (!text.startsWith("+")) return;
  hunk.new -= 1;
  const line = hunk.line++;
  const normalised = normalise(text.slice(1));
  if (normalised !== "") add({ line, text: normalised });
}

/** Where each file of commit `sha` is at HEAD: renamed (new path), deleted (undefined) or unchanged (absent). */
function movesSince(git, sha) {
  const fields = git("diff", "-M", "--name-status", "-z", sha, "HEAD").split("\0");
  const moves = new Map();
  for (let at = 0; at < fields.length - 1;) {
    const status = fields[at];
    if (status.startsWith("R")) moves.set(fields[at + 1], fields[at + 2]);
    if (status === "D") moves.set(fields[at + 1], undefined);
    at += /^[RC]/.test(status) ? 3 : 2;
  }
  return moves;
}

/** Each RED line, with the path its file has at HEAD (undefined: deleted). */
function frozenLines(git, shas) {
  return shas.flatMap((sha) => {
    const moves = movesSince(git, sha);
    return addedLines(git("show", "--format=", "-U0", "--no-color", "-M", sha)).map((added) => ({
      ...added,
      sha: sha.slice(0, 7),
      head: moves.has(added.file) ? moves.get(added.file) : added.file,
    }));
  });
}

/** The RED lines no longer at HEAD; equal lines count one each, so one of two copies can go missing. */
function missingLines(git, frozen) {
  const pools = new Map();
  const pool = (path) => {
    if (!pools.has(path)) pools.set(path, countLines(path === undefined ? "" : headText(git, path)));
    return pools.get(path);
  };
  return frozen.filter(({ head, text }) => {
    const left = pool(head).get(text) ?? 0;
    pool(head).set(text, left - 1);
    return left <= 0;
  });
}

function headText(git, path) {
  try {
    return git("show", `HEAD:${path}`);
  } catch {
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

function verdict(missing, total, body) {
  const counted = `${missing.length} of ${total} RED test lines changed or removed`;
  const section = exceptionSection(body);
  if (section === "") return { code: 1, summary: `${counted}. ${FIX}` };
  const files = [...new Set(missing.map(({ file, head }) => head ?? file))];
  const unnamed = files.filter((path) => !section.includes(path) && !section.includes(basename(path)));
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
  const git = gitIn(cwd);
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
  const lines = missing.map(({ file, head, line, sha, text }) => `${head ?? file}:${line} (RED ${sha})  ${text}`);
  return { code, report: [...lines, `frozen-check: ${summary}`].join("\n") };
}
