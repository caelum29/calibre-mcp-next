// What one `claude -p --output-format json` run printed, for the #587 backtest and the live shadow (#626): the
// CLI prints an array of events when a turn ran, and one result object when it failed before one (2.1.346 on
// a rejected token), so both shapes are read. A failure is named by a problem class that holds no answer text,
// since an answer's text may hold a label.

/** The run's result event and the model its init event names; undefined when `stdout` is not JSON. */
export function runOf(stdout) {
  throw new Error(`not implemented: runOf(${stdout.length} characters)`);
}

/** One answer of a run that exited with `code`: its text, model and cost, or the problem class it failed with. */
export function answerOf(stdout, code) {
  throw new Error(`not implemented: answerOf(${stdout.length} characters, ${code})`);
}
