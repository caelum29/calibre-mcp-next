// The model of a `pnpm tool:eval` run (#652): `--model` wins over `TOOL_EVAL_MODEL`, which wins over
// the Haiku default; an empty variable counts as unset.
import { describe, expect, it } from "vitest";
import { DEFAULT_EVAL_MODEL, resolveEvalModel } from "../../../scripts/lib/tool-eval/eval-model.mjs";

describe("resolveEvalModel", () => {
  it("defaults to claude-haiku-5-5 with no flag and no variable", () => {
    expect(DEFAULT_EVAL_MODEL).toBe("claude-haiku-5-5");
    expect(resolveEvalModel(undefined, {})).toBe("claude-haiku-5-5");
  });

  it("takes the model from TOOL_EVAL_MODEL over the default", () => {
    expect(resolveEvalModel(undefined, { TOOL_EVAL_MODEL: "claude-sonnet-5-5" })).toBe("claude-sonnet-5-5");
  });

  it("lets --model win over TOOL_EVAL_MODEL", () => {
    expect(resolveEvalModel("claude-opus-5-5", { TOOL_EVAL_MODEL: "claude-haiku-5-5" })).toBe("claude-opus-5-5");
  });

  it("reads an empty TOOL_EVAL_MODEL as unset", () => {
    expect(resolveEvalModel(undefined, { TOOL_EVAL_MODEL: "" })).toBe("claude-haiku-5-5");
  });
});
