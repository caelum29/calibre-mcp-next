// What one `claude -p --output-format json` run printed, for the #587 backtest and the live shadow (#626): the
// CLI prints an array of events when a turn ran, and one result object when it failed before one (2.1.346 on
// a rejected token), so both shapes are read. A failure is named by a problem class that holds no answer text,
// since an answer's text may hold a label.

const isResult = (event) => event?.type === "result";
const isInit = (event) => event?.type === "system" && event.subtype === "init";

/** The run's result event and the model its init event names; undefined when `stdout` is not JSON. */
export function runOf(stdout) {
  let parsed;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    return undefined;
  }
  if (!Array.isArray(parsed)) return isResult(parsed) ? { result: parsed } : {};
  return { model: parsed.find(isInit)?.model, result: parsed.find(isResult) };
}

/** The problem class of a result event that failed, or undefined when it answered; never its text. */
function errorOf(result) {
  if (result === undefined) return "claude printed no result";
  if (result.is_error !== true) return undefined;
  const status = result.api_error_status;
  return Number.isInteger(status)
    ? `claude reported an error (api_error_status ${status})`
    : "claude reported an error";
}

/** One answer of a run that exited with `code`: its text, model and cost, or the problem class it failed with. */
export function answerOf(stdout, code) {
  const run = runOf(stdout);
  if (run === undefined) return { text: "", error: `claude exited with ${code} and printed no JSON` };
  const { model, result } = run;
  const error = errorOf(result);
  const text = error === undefined && typeof result.result === "string" ? result.result : "";
  return { model, text, costUsd: result?.total_cost_usd, error };
}
