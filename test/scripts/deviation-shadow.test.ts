// The live Deviation shadow's decisions (#598): which PR bodies the CI job labels, which rubric it may run,
// where the encrypted labels go, and when a failed call means the subscription token needs renewing.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  artifactName,
  authFailed,
  noLabelProblem,
  recipientProblem,
  rubricProblem,
  skipReason,
} from "../../scripts/lib/deviation-shadow.mjs";

const HEAD = "aa79d2314e0b9c7f1d8e2a6b5c4f3e2d1c0b9a87";

function body({ deviations = "none", frozen }: { deviations?: string; frozen?: string } = {}): string {
  const frozenSection = frozen === undefined ? "" : `## Frozen-test exception\n\n${frozen}\n\n`;
  return `## Summary\n\nCloses #598.\n\n## Deviations\n\n${deviations}\n\n${frozenSection}## Test plan\n\n- \`pnpm check\`: pass\n`;
}

const DEVIATION = "- **Retry limit.** The job asks the model 3 times, not 5.";

describe("skipReason (#598)", () => {
  it("labels a body with an undecided Deviation", () => {
    expect(skipReason(body({ deviations: DEVIATION }), { parity: false })).toBeUndefined();
  });

  it("labels a body with an undecided Frozen-test exception item", () => {
    const frozen = "- `test/scripts/red.test.ts`: the fake gh moved to a helper.";
    expect(skipReason(body({ frozen }), { parity: false })).toBeUndefined();
  });

  it.each([
    ["`none` under Deviations", body()],
    ["no Deviations section", "## Summary\n\nCloses #598.\n"],
    ["only a comment under Deviations", body({ deviations: "<!-- none yet -->" })],
  ])("skips a body with %s: no item, so no model call", (_name, text) => {
    expect(skipReason(text, { parity: false })).toBe("no-items");
  });

  it("skips a body that already holds a Decided by Artem line, so the labels freeze before his first decision", () => {
    const text = body({ deviations: `${DEVIATION}\n  Decided by Artem 2026-12-12: (a) keep 3` });
    expect(skipReason(text, { parity: false })).toBe("decided");
  });

  it("skips a body once Artem decided one Deviation of two", () => {
    const deviations = `${DEVIATION}\n  Decided by Artem 2026-12-12: (a) keep 3\n- **Timeout.** 50 minutes.`;
    expect(skipReason(body({ deviations }), { parity: false })).toBe("decided");
  });

  // guard-git wants each Frozen-test bullet approved when the PR opens, so an approval freezes nothing (#601, 5b)
  it("labels a body whose Frozen-test item already holds an Approved by Artem line", () => {
    const frozen = "- `test/scripts/red.test.ts`: moved.\n  Approved by Artem 2026-12-12: frozen ok";
    expect(skipReason(body({ deviations: DEVIATION, frozen }), { parity: false })).toBeUndefined();
  });

  it("labels a body with only an approved Frozen-test item", () => {
    const frozen = "- `test/scripts/red.test.ts`: moved.\n  Approved by Artem 2026-12-12: frozen ok";
    expect(skipReason(body({ frozen }), { parity: false })).toBeUndefined();
  });

  it("labels a decided body on a parity re-run", () => {
    const text = body({ deviations: `${DEVIATION}\n  Decided by Artem 2026-12-12: (a) keep 3` });
    expect(skipReason(text, { parity: true })).toBeUndefined();
  });

  it("skips a body without items on a parity re-run too", () => {
    expect(skipReason(body(), { parity: true })).toBe("no-items");
  });
});

describe("rubricProblem (#598)", () => {
  it("accepts the rubric frozen at 963034e0", () => {
    expect(rubricProblem("5932f6e2f92262d03d38521fd2c1d59b16149677")).toBeUndefined();
  });

  it("refuses any other blob, naming both", () => {
    expect(rubricProblem("0123456789abcdef0123456789abcdef01234567")).toBe(
      "the classifier rubric is blob 0123456789abcdef0123456789abcdef01234567, not the frozen " +
        "5932f6e2f92262d03d38521fd2c1d59b16149677 (963034e0): no label is written",
    );
  });
});

describe("artifactName (#598)", () => {
  it("holds the PR number and the head SHA", () => {
    expect(artifactName({ pr: 598, headSha: HEAD, parity: false })).toBe(`deviation-shadow-598-${HEAD}`);
  });

  it("starts with parity- on a parity re-run", () => {
    expect(artifactName({ pr: 452, headSha: HEAD, parity: true })).toBe(`parity-deviation-shadow-452-${HEAD}`);
  });
});

describe("recipientProblem (#598)", () => {
  it("refuses a recipient with a newline inside it: only a final one is dropped", () => {
    expect(recipientProblem("age1ql3z7hjy54pw3hyww5ayyfg7zqgvc7w3j2el\nw8zmrj2kg5sfn9aqmcac8p")).toBe(
      "the repository variable DEVIATION_SHADOW_AGE_RECIPIENT is not an age recipient (age1…): no label is written",
    );
  });

  it.each([undefined, "", "\n"])("fails closed when the recipient is %j", (value) => {
    expect(recipientProblem(value)).toBe(
      "the repository variable DEVIATION_SHADOW_AGE_RECIPIENT is not set: no label is written unencrypted",
    );
  });

  it.each([
    ["an X25519 recipient", "age1ql3z7hjy54pw3hyww5ayyfg7zqgvc7w3j2elw8zmrj2kg5sfn9aqmcac8p"],
    ["a post-quantum recipient", "age1pq1qsc4w5v4tt6tj3h0ccd5g4ktrvgzxhjnsdsc02adf2qwpkrs9damgw7gygqapwuucz2ah"],
  ])("accepts %s", (_name, value) => {
    expect(recipientProblem(value)).toBeUndefined();
  });

  it.each([
    ["a secret key", "AGE-SECRET-KEY-1QQQ"],
    ["a recipient with a space before it", " age1ql3z7hjy54pw3hyww5ayyfg7zqgvc7w3j2elw8zmrj2kg5sfn9aqmcac8p"],
  ])("refuses %s, without echoing it", (_name, value) => {
    expect(recipientProblem(value)).toBe(
      "the repository variable DEVIATION_SHADOW_AGE_RECIPIENT is not an age recipient (age1…): no label is written",
    );
  });
});

// the result event `claude -p --output-format json` printed on 2026-12-12 for an invalid OAuth token
const AUTH_FAILURE = [
  { type: "system", subtype: "init", model: "claude-sonnet-5-5", apiKeySource: "none" },
  { type: "system", subtype: "api_retry", attempt: 1, error_status: 401, error: "authentication_failed" },
  {
    type: "result",
    subtype: "success",
    is_error: true,
    api_error_status: 401,
    api_error_type: "authentication_error",
    result: "Failed to authenticate. API Error: 401 OAuth access token is invalid.",
  },
];

describe("authFailed (#598)", () => {
  it("sees an authentication failure in the result event", () => {
    expect(authFailed(JSON.stringify(AUTH_FAILURE))).toBe(true);
  });

  it.each([
    ["the 401 status alone", { type: "result", is_error: true, api_error_status: 401 }],
    ["the authentication_error type alone", { type: "result", is_error: true, api_error_type: "authentication_error" }],
  ])("sees one from %s", (_name, result) => {
    expect(authFailed(JSON.stringify([result]))).toBe(true);
  });

  it("does not for output with no result event", () => {
    expect(authFailed(JSON.stringify([{ type: "system", subtype: "init" }]))).toBe(false);
  });

  it.each([
    ["an answer", [{ type: "result", is_error: false, result: "[]" }]],
    ["an overload", [{ type: "result", is_error: true, api_error_status: 529, result: "Overloaded" }]],
    ["no JSON", "Error: spawn claude ENOENT"],
  ])("does not for %s", (_name, output) => {
    expect(authFailed(typeof output === "string" ? output : JSON.stringify(output))).toBe(false);
  });
});

describe("skipReason: a marker quoted in a code span (#603)", () => {
  it("labels a body whose Deviation only quotes a decision", () => {
    const deviations = `${DEVIATION} The doc shows \`Decided by Artem 2026-01-01: ok\`.`;
    expect(skipReason(body({ deviations }), { parity: false })).toBeUndefined();
  });
});

describe("skipReason: a marker quoted in a fenced block (#604)", () => {
  it.each([
    ["an indented fence", "\n  ```\n  Decided by Artem 2026-01-01: ok\n  ```"],
    ["a column-0 fence", "\n```\nDecided by Artem 2026-01-01: ok\n```"],
  ])("labels a body whose Deviation only quotes a decision in %s", (_label, fence) => {
    expect(skipReason(body({ deviations: `${DEVIATION}${fence}` }), { parity: false })).toBeUndefined();
  });
});

describe("authFailed: one result object (#626)", () => {
  it("sees the failure in the real object 2.1.346 printed for a rejected token", () => {
    const output = readFileSync(
      join(import.meta.dirname, "../fixtures/deviation-shadow/claude-2.1.346-rejected-token.json"),
      "utf8",
    );
    expect(authFailed(output)).toBe(true);
  });

  it.each([
    ["the 401 status alone", { type: "result", is_error: true, api_error_status: 401 }],
    ["the authentication_error type alone", { type: "result", is_error: true, api_error_type: "authentication_error" }],
  ])("sees one from %s", (_name, result) => {
    expect(authFailed(JSON.stringify(result))).toBe(true);
  });

  it.each([
    ["an answer", { type: "result", is_error: false, result: "[]" }],
    ["an overload", { type: "result", is_error: true, api_error_status: 529, result: "Overloaded" }],
    ["an object that is not a result event", { type: "system", api_error_status: 401 }],
  ])("does not for %s", (_name, output) => {
    expect(authFailed(JSON.stringify(output))).toBe(false);
  });
});

describe("noLabelProblem (#626)", () => {
  it("names each failed model with its distinct problem classes, in order", () => {
    const failures = [
      { model: "opus", problems: ["claude printed no result", "claude reported an error", "claude printed no result"] },
      { model: "sonnet", problems: ["the answer did not parse as verdicts"] },
    ];
    expect(noLabelProblem(failures)).toBe(
      "no model labelled, so no label is written; " +
        "opus: claude printed no result, claude reported an error; " +
        "sonnet: the answer did not parse as verdicts",
    );
  });
});
