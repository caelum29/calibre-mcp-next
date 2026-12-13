// Types for claude-output.mjs, so the TypeScript tests can import it without allowJs.

/** The fields of the CLI's result event that the backtest and the shadow read. */
export interface ResultEvent {
  type: "result";
  is_error?: boolean;
  result?: string;
  total_cost_usd?: number;
  api_error_status?: number | null;
  api_error_type?: string;
}

/** The run's result event and the model its init event names. */
export interface ClaudeRun {
  model?: string;
  result?: ResultEvent;
}

/** One answer: its text, or the problem class it failed with, which never holds the answer's text. */
export interface ClaudeAnswer {
  text: string;
  model?: string;
  costUsd?: number;
  error?: string;
}

/** The run's result event and the model its init event names; undefined when `stdout` is not JSON. */
export function runOf(stdout: string): ClaudeRun | undefined;

/** One answer of a run that exited with `code`: its text, model and cost, or the problem class it failed with. */
export function answerOf(stdout: string, code: number | null): ClaudeAnswer;
