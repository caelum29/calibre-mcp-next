// The Stryker arguments of `pnpm mutate` (ADR-0018) and what it reads back from a run (#168).

/** The first run for `pnpm mutate <argv>`: the named files, or else the branch's lines; null when there are none. */
export function strykerArgs() {
  throw new Error("not implemented: #168");
}

/** The second run: only the `targets` lines, with a long timeout, and argv's other arguments. */
export function recheckArgs() {
  throw new Error("not implemented: #168");
}

/** The names of the tests that failed Stryker's dry run, from its log. */
export function failedTests() {
  throw new Error("not implemented: #168");
}
