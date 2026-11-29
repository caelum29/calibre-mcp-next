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

// Stryker counts a Timeout as killed, but a long-timeout re-run turned 9 of 13 into survivors (#130)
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
        column: location.start.column,
        status,
        mutator: mutatorName,
        replacement,
      }));
  });
}

const within = (ranges, line) => ranges.some(([start, end]) => line >= start && line <= end);

/** Stryker `--mutate` entries for the second run: one `file:line-line` per line holding a Timeout mutant. */
export function recheckTargets(survivors) {
  const lines = survivors
    .filter(({ status }) => status === "Timeout")
    .map(({ file, line }) => `${file}:${line}-${line}`);
  return [...new Set(lines)];
}

/** The first run's survivors, with those on the re-checked lines replaced by the second run's. */
export function recheckedSurvivors(first, second) {
  const rechecked = new Set(recheckTargets(first));
  const on = ({ file, line }) => rechecked.has(`${file}:${line}-${line}`);
  return [...first.filter((s) => !on(s)), ...second.filter(on)];
}
