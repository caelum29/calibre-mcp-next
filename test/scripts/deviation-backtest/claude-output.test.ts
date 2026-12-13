// The reader of `claude -p --output-format json` (#626): the pinned CLI prints an array of events when a turn
// ran and one result object when it failed before one, and a failure is named without the answer's text.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { answerOf } from "../../../scripts/lib/deviation-backtest/claude-output.mjs";

// what 2.1.346 printed on 2026-12-13 for an invalid OAuth token, run with an empty HOME: one object, no init event
const REJECTED_TOKEN = readFileSync(
  join(import.meta.dirname, "../../fixtures/deviation-shadow/claude-2.1.346-rejected-token.json"),
  "utf8",
);
const SECRET = "the answer said the shadow label is purple walrus 4k9";

describe("answerOf (#626)", () => {
  it("reads an answer from the array of events", () => {
    // the shape 2.1.346 printed on 2026-12-13 for a turn that ran
    const events = [
      { type: "system", subtype: "init", model: "claude-haiku-5-5" },
      { type: "assistant", message: {} },
      { type: "rate_limit_event" },
      { type: "result", subtype: "success", is_error: false, result: "[]", total_cost_usd: 0.0001834 },
    ];
    expect(answerOf(JSON.stringify(events), 0)).toEqual({ model: "claude-haiku-5-5", text: "[]", costUsd: 0.0001834 });
  });

  it("takes the model from the init event, not from a system event before it", () => {
    const events = [
      { type: "system", subtype: "api_retry", attempt: 1, error_status: 529 },
      { type: "system", subtype: "init", model: "claude-sonnet-5-5" },
      { type: "result", is_error: false, result: "[]" },
    ];
    expect(answerOf(JSON.stringify(events), 0).model).toBe("claude-sonnet-5-5");
  });

  it("reads an empty answer from a result event with no text", () => {
    expect(answerOf(JSON.stringify({ type: "result", is_error: false }), 0)).toEqual({ text: "" });
  });

  it("reads an answer from one result object, with no model name", () => {
    const result = { type: "result", subtype: "success", is_error: false, result: "[]", total_cost_usd: 0.02 };
    expect(answerOf(JSON.stringify(result), 0)).toEqual({ text: "[]", costUsd: 0.02 });
  });

  it("names the status of the error in the real object a rejected token printed", () => {
    expect(answerOf(REJECTED_TOKEN, 1)).toEqual({
      text: "",
      costUsd: 0,
      error: "claude reported an error (api_error_status 401)",
    });
  });

  it.each([
    ["the array of events", (result: object) => [{ type: "system", subtype: "init", model: "claude-x" }, result]],
    ["one result object", (result: object) => result],
  ])("names an error in %s without its text", (_name, shape) => {
    const failures = [
      { type: "result", is_error: true, api_error_status: 529, result: SECRET },
      { type: "result", is_error: true, api_error_status: null, result: SECRET },
      { type: "result", is_error: true, api_error_status: "529", result: SECRET },
    ];
    const answers = failures.map((result) => answerOf(JSON.stringify(shape(result)), 1));
    expect(answers.map(({ text, error }) => ({ text, error }))).toEqual([
      { text: "", error: "claude reported an error (api_error_status 529)" },
      { text: "", error: "claude reported an error" },
      { text: "", error: "claude reported an error" },
    ]);
    expect(JSON.stringify(answers)).not.toContain("walrus");
  });

  it.each([
    ["an array with no result event", [{ type: "system", subtype: "init", model: "claude-x" }]],
    ["an object that is not a result event", { type: "system", subtype: "init" }],
    ["null", null],
  ])("says claude printed no result for %s", (_name, output) => {
    expect(answerOf(JSON.stringify(output), 1).error).toBe("claude printed no result");
  });

  it("says claude printed no JSON, with its exit code", () => {
    expect(answerOf(`Error: ${SECRET}`, 1)).toEqual({ text: "", error: "claude exited with 1 and printed no JSON" });
  });
});
