// Which model a `pnpm tool:eval` run uses (#652): the standing rule is Haiku only, so a run with no
// `--model` and no `TOOL_EVAL_MODEL` must not fall back to a dearer model.

/** The model every eval runs on unless told otherwise. */
export const DEFAULT_EVAL_MODEL = "claude-haiku-5-5";

/** The run's model: `--model`, else a non-empty `TOOL_EVAL_MODEL`, else the default. */
export function resolveEvalModel(flag: string | undefined, env: Record<string, string | undefined>): string {
  const fromEnv = env["TOOL_EVAL_MODEL"];
  return flag ?? (fromEnv === undefined || fromEnv === "" ? DEFAULT_EVAL_MODEL : fromEnv);
}
