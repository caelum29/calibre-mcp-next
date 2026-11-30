// The lines a branch changed, from `git diff -U0`, for `pnpm mutate` (ADR-0018): Stryker mutates
// only those ranges, and the report names the survivors on them. A moved file counts only its
// edited lines, so a layout move does not mutate every file it renamed (retro 6).

const FILE = /^\+\+\+ (?:b\/(.+)|\/dev\/null)$/;
const HUNK = /^@@ -\S+ \+(\d+)(?:,(\d+))? @@/;

/** Each file's changed line ranges, `[start, end]` on the new side; a hunk that only deletes adds none. */
export function changedLines(diff) {
  const changed = {};
  let file;
  for (const line of diff.split("\n")) {
    const header = FILE.exec(line);
    if (header) {
      file = header[1];
      continue;
    }
    const hunk = file === undefined ? null : HUNK.exec(line);
    const count = hunk ? Number(hunk[2] ?? 1) : 0;
    if (count === 0) continue;
    const start = Number(hunk[1]);
    (changed[file] ??= []).push([start, start + count - 1]);
  }
  return changed;
}

/** Stryker `--mutate` entries, one `file:start-end` per changed range. */
export function mutateTargets(changed) {
  return Object.entries(changed).flatMap(([file, ranges]) => ranges.map(([start, end]) => `${file}:${start}-${end}`));
}

// Stryker counts a Timeout as killed, yet a hung test proves nothing: at a 60 s timeout 9 of 13
// such mutants survived (#130), so a Timeout is listed until a re-run settles it
const UNKILLED = new Set(["Survived", "NoCoverage", "Timeout"]);

/** The Survived, NoCoverage and Timeout mutants of a Stryker JSON report that start on a changed line. */
export function survivorsOn(report, changed) {
  return Object.entries(report.files).flatMap(([path, { mutants }]) => {
    // the report may key a file by its absolute path
    const file = Object.keys(changed).find((name) => path === name || path.endsWith(`/${name}`));
    if (file === undefined) return [];
    return mutants
      .filter(({ status, location }) => UNKILLED.has(status) && within(changed[file], location.start.line))
      .map(({ status, location, mutatorName, replacement }) => ({
        file,
        line: location.start.line,
        endLine: location.end.line,
        column: location.start.column,
        status,
        mutator: mutatorName,
        replacement,
      }));
  });
}

const within = (ranges, line) => ranges.some(([start, end]) => line >= start && line <= end);

const lineKey = ({ file, line }) => `${file}:${line}`;

/**
 * Stryker `--mutate` entries for the second run: one `file:line-end` per line holding a Timeout
 * mutant, reaching the last line of every survivor that starts there.
 */
export function recheckTargets(survivors) {
  const timedOut = new Set(survivors.filter(({ status }) => status === "Timeout").map(lineKey));
  const ends = new Map();
  for (const survivor of survivors.filter((s) => timedOut.has(lineKey(s)))) {
    // Stryker mutates only what a range holds whole, and a timed-out block spans lines
    const end = Math.max(ends.get(lineKey(survivor)) ?? 0, survivor.endLine ?? survivor.line);
    ends.set(lineKey(survivor), end);
  }
  return [...ends].map(([key, end]) => `${key}-${end}`);
}

/** The first run's survivors, with those on the re-checked lines replaced by the second run's. */
export function recheckedSurvivors(first, second) {
  const rechecked = new Set(first.filter(({ status }) => status === "Timeout").map(lineKey));
  const isRechecked = (survivor) => rechecked.has(lineKey(survivor));
  return [...first.filter((s) => !isRechecked(s)), ...second.filter(isRechecked)];
}

// the server's TypeScript and the scripts' shared modules; entry points and tests stay out (ADR-0032)
const SCOPES = [
  { dir: "src", extension: ".ts" },
  { dir: "scripts/lib", extension: ".mjs" },
];
/** The folders `pnpm mutate` diffs when no `--mutate` names the files (ADR-0032). */
export const MUTATED_DIRS = SCOPES.map(({ dir }) => dir);
const isMutated = (file) => SCOPES.some(({ dir, extension }) => file.startsWith(`${dir}/`) && file.endsWith(extension));

/** The lines `pnpm mutate` mutates with no `--mutate`: the diff's and each untracked file's, in scope. */
export function branchLines(diff, untracked) {
  // an untracked file is new in every line
  const whole = Object.entries(untracked).map(([file, count]) => [file, [[1, count]]]);
  const all = { ...changedLines(diff), ...Object.fromEntries(whole) };
  return Object.fromEntries(Object.entries(all).filter(([file]) => isMutated(file)));
}
