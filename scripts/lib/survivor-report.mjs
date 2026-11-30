// The survivor list `pnpm mutate` prints and writes to a file (#253, retro 13): printed once, after
// the Timeout re-run when there is one, so a truncated pipe still leaves the full list on disk.

/** Where `pnpm mutate` writes the final survivor list. */
export const SURVIVORS_FILE = "reports/mutation/survivors.txt";

const isTimeout = ({ status }) => status === "Timeout";

// restated where the agent decides what to do with a survivor: in PR #258 one deleted a real guard (ADR-0036)
const SURVIVOR_RULE =
  "mutate: kill a real survivor with a test; list an equivalent one in the PR with a reason. " +
  "Never change src/ or scripts/lib/ only to kill a mutant (ADR-0036).\n";

/** The one line that stands for the first run's list when its Timeout mutants are re-run. */
export function recheckLine(survivors, targets, seconds) {
  const timedOut = survivors.filter(isTimeout).length;
  return (
    `\nmutate: ${survivors.length} survivor(s), ${timedOut} with a Timeout: ` +
    `re-running ${targets.length} line(s) at a ${seconds} s timeout\n`
  );
}

/** The final survivor list: what `pnpm mutate` prints (with the survivor rule when one survived), and the file text (the list alone). */
export function survivorReport(survivors, recheck) {
  // only the re-run settles a Timeout (#130); before it, or when it failed, the mutant may still die
  const verified = recheck === "done";
  const heading = `mutate: ${survivors.length} survivor(s) on changed lines${verified ? ", after the Timeout re-run" : ""}\n`;
  const lines = survivors.map((s) => {
    const status = isTimeout(s) && !verified ? "Timeout (unverified)" : s.status;
    return `  ${s.file}:${s.line}:${s.column} ${status} ${s.mutator} → ${s.replacement ?? ""}\n`;
  });
  const file = heading + lines.join("");
  const failed = recheck === "failed" ? "mutate: the re-run failed; the Timeout mutants above stay unverified.\n" : "";
  const rule = survivors.length > 0 ? SURVIVOR_RULE : "";
  return { stdout: `\n${file}${failed}${rule}mutate: survivor list in ${SURVIVORS_FILE}\n`, file };
}
