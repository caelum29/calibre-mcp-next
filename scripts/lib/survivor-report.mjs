// The survivor list `pnpm mutate` prints and writes to a file (#253, retro 13): printed once, after
// the Timeout re-run when there is one, so a truncated pipe still leaves the full list on disk.

/** Where `pnpm mutate` writes the final survivor list. */
export const SURVIVORS_FILE = "reports/mutation/survivors.txt";

/** The one line that stands for the first run's list when its Timeout mutants are re-run. */
export function recheckLine(_survivors, _targets, _seconds) {
  throw new Error("not implemented");
}

/** The final survivor list: what `pnpm mutate` prints, and the file text (the list alone). */
export function survivorReport(_survivors, _recheck) {
  throw new Error("not implemented");
}
