// `pnpm deviation-classify <pr>`, the live Deviation shadow's CI entry point (#598), on a throwaway
// repository with stand-ins for `gh` and `claude` on PATH: it labels a PR's items with the frozen rubric and
// writes them only encrypted, so its output says how many items it labelled and never what they are.
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { env, git, script, tempDir, write } from "../hooks/temp-repo.js";

const CLI = join(import.meta.dirname, "../../scripts/deviation-classify.mjs");

// answers `gh api repos/{owner}/{repo}/pulls/<n>` with the PR in FAKE_PR
const FAKE_GH = String.raw`#!/usr/bin/env node
process.stdout.write(process.env.FAKE_PR);
`;
// logs each call with its stdin, then prints FAKE_CLAUDE_<MODEL> or FAKE_CLAUDE and exits with FAKE_CLAUDE_EXIT
const FAKE_CLAUDE = String.raw`#!/usr/bin/env node
const { appendFileSync, readFileSync } = require("node:fs");
const { join } = require("node:path");
const stdin = readFileSync(0, "utf8");
const model = process.argv[process.argv.indexOf("--model") + 1];
appendFileSync(join(__dirname, "claude.log"), JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd(), stdin }) + "\n");
const output = process.env["FAKE_CLAUDE_" + model.toUpperCase()] ?? process.env.FAKE_CLAUDE;
process.stdout.write(output.replaceAll("MODEL", model));
process.exitCode = Number(process.env.FAKE_CLAUDE_EXIT ?? 0);
`;
// "encrypts" by writing a header, the recipients file and the plaintext, so the test can read the record
const FAKE_AGE = String.raw`#!/usr/bin/env node
const { readFileSync, writeFileSync } = require("node:fs");
const args = process.argv.slice(2);
const at = (flag) => args[args.indexOf(flag) + 1];
const recipients = readFileSync(at("-R"), "utf8");
// FAKE_AGE_FAIL_ON makes it refuse one output file, as a full disk or a crash would
if (process.env.FAKE_AGE_FAIL_ON && at("-o").endsWith(process.env.FAKE_AGE_FAIL_ON)) process.exit(1);
writeFileSync(at("-o"), JSON.stringify({ fake: "age", args, recipients, plaintext: readFileSync(0, "utf8") }));
`;

// kept for the whole file: tempDir() folders go after each test
const bin = mkdtempSync(join(tmpdir(), "deviation-classify-bin-"));
script(bin, "gh", FAKE_GH);
script(bin, "claude", FAKE_CLAUDE);
const fakeAge = mkdtempSync(join(tmpdir(), "deviation-classify-age-"));
script(fakeAge, "age", FAKE_AGE);
afterAll(() => {
  for (const dir of [bin, fakeAge]) rmSync(dir, { recursive: true, force: true });
});

const AGE = (() => {
  try {
    return execFileSync("which", ["age"], { encoding: "utf8" }).trim() || undefined;
  } catch {
    return undefined;
  }
})();

const DEVIATION = "- **Retry limit.** The job asks the model 3 times, not 5.";
const SECRET_WHY = "the retry limit came from nowhere zq7";
// an X25519 recipient; its identity is not needed with the stand-in
const RECIPIENT = "age1ql3z7hjy54pw3hyww5ayyfg7zqgvc7w3j2elw8zmrj2kg5sfn9aqmcac8p";

function body(deviations: string): string {
  return `## Summary\n\nCloses #598.\n\n## Deviations\n\n${deviations}\n\n## Test plan\n\n- \`pnpm check\`: pass\n`;
}

/** A repository whose head commit adds `src/a.ts` on top of `main`. */
function repo() {
  const root = tempDir();
  git(root, "init", "-q", "-b", "main");
  write(root, "README.md", "readme\n");
  git(root, "add", ".");
  git(root, "commit", "-q", "-m", "base");
  const base = git(root, "rev-parse", "HEAD").trim();
  git(root, "switch", "-q", "-c", "feature");
  write(root, "src/a.ts", "export const retries = 3;\n");
  git(root, "add", ".");
  git(root, "commit", "-q", "-m", "head");
  return { root, base, head: git(root, "rev-parse", "HEAD").trim() };
}

function verdictsAnswer(label: string): string {
  const verdicts = [{ item: "D1", kind: "deviation", label, rule: "D-OPEN", why: SECRET_WHY }];
  return JSON.stringify([
    { type: "system", subtype: "init", model: "claude-MODEL-test" },
    { type: "result", is_error: false, result: JSON.stringify(verdicts), total_cost_usd: 0.01 },
  ]);
}

/** One `claude` call the stand-in logged. */
const CALL = z.object({ args: z.array(z.string()), cwd: z.string(), stdin: z.string() });
/** What the stand-in `age` wrote instead of ciphertext. */
const SEALED = z.object({ args: z.array(z.string()), recipients: z.string(), plaintext: z.string() });
/** The part of a label record the tests read whole. */
const LABEL = z.object({ attempts: z.array(z.unknown()), verdicts: z.array(z.object({ why: z.string() })).nullable() });

const sealedIn = (out: string, file: string) => SEALED.parse(JSON.parse(readFileSync(join(out, file), "utf8")));

/** The frozen rubric's `claude -p` flags for `model`. */
const flags = (model: string) => [
  "-p",
  "--model",
  model,
  "--effort",
  "high",
  "--tools",
  "",
  "--setting-sources",
  "",
  "--strict-mcp-config",
  "--no-session-persistence",
  "--system-prompt-file",
  expect.stringMatching(/rubric\.md$/) as unknown,
  "--output-format",
  "json",
];

interface Run {
  prBody: string;
  args?: string[];
  vars?: Record<string, string | undefined>;
  claude?: string;
  claudeExit?: number;
  agePath?: string;
}

/** The CLI on PR #598 of a fresh repository, with what it printed, wrote and asked `claude`. */
function classify({ prBody, args = [], vars = {}, claude = verdictsAnswer("critical"), claudeExit = 0, agePath }: Run) {
  const { root, base, head } = repo();
  const out = join(tempDir(), "out");
  const outputFile = join(tempDir(), "github-output");
  write(outputFile, "", "");
  const {
    CLAUDE_CODE_OAUTH_TOKEN: _token,
    DEVIATION_SHADOW_AGE_RECIPIENT: _recipient,
    GITHUB_OUTPUT: _output,
    ...clean
  } = env;
  const run = spawnSync("node", [CLI, "598", "--out", out, ...args], {
    cwd: root,
    encoding: "utf8",
    env: {
      ...clean,
      PATH: `${bin}:${agePath ?? fakeAge}:${env["PATH"] ?? ""}`,
      FAKE_PR: JSON.stringify({ number: 598, body: prBody, base: { sha: base }, head: { sha: head } }),
      FAKE_CLAUDE: claude,
      FAKE_CLAUDE_EXIT: String(claudeExit),
      GITHUB_OUTPUT: outputFile,
      ...vars,
    },
  });
  const log = join(bin, "claude.log");
  const calls = existsSync(log)
    ? readFileSync(log, "utf8")
        .trim()
        .split("\n")
        .map((line) => CALL.parse(JSON.parse(line)))
    : [];
  rmSync(log, { force: true });
  const files = existsSync(out) ? readdirSync(out).toSorted() : [];
  return { root, base, head, out, run, calls, files, output: readFileSync(outputFile, "utf8") };
}

const printed = ({ run }: { run: { stdout: string; stderr: string } }) => `${run.stdout}${run.stderr}`;

describe("scripts/deviation-classify.mjs (#598)", () => {
  it("prints the dry run's input hash and size, with no token, recipient or model call", () => {
    const result = classify({ prBody: body(DEVIATION), args: ["--dry-run"] });
    const diff = git(result.root, "diff", "--no-color", `${result.base}...${result.head}`);
    const input = [
      "<deviations>",
      '<item id="D1">',
      DEVIATION,
      "</item>",
      "</deviations>",
      "<frozen_test_exception>",
      "</frozen_test_exception>",
      "<diff>",
      diff.replace(/\n$/, ""),
      "</diff>",
      "",
    ].join("\n");
    const sha = createHash("sha256").update(input).digest("hex");
    expect({ status: result.run.status, stdout: result.run.stdout, calls: result.calls, files: result.files }).toEqual({
      status: 0,
      stdout: `input sha256 ${sha}, ${Buffer.byteLength(input)} bytes\n`,
      calls: [],
      files: [],
    });
  });

  it("makes no model call for a body without items", () => {
    const result = classify({ prBody: body("none"), vars: { DEVIATION_SHADOW_AGE_RECIPIENT: RECIPIENT } });
    expect({ status: result.run.status, stdout: result.run.stdout, calls: result.calls }).toEqual({
      status: 0,
      stdout: "skipped #598: no Deviation or Frozen-test exception item\n",
      calls: [],
    });
  });

  it("makes no model call once Artem decided an item", () => {
    const decided = `${DEVIATION}\n  Decided by Artem 2026-12-12: (a) keep 3`;
    const result = classify({ prBody: body(decided), vars: { DEVIATION_SHADOW_AGE_RECIPIENT: RECIPIENT } });
    expect({ status: result.run.status, stdout: result.run.stdout, calls: result.calls }).toEqual({
      status: 0,
      stdout: "skipped #598: Artem already decided an item, so the labels stay on the head before it\n",
      calls: [],
    });
  });

  it("writes no artifact and says why when the recipient variable is unset", () => {
    const result = classify({ prBody: body(DEVIATION) });
    expect({ stdout: result.run.stdout, calls: result.calls, files: result.files, output: result.output }).toEqual({
      stdout:
        "::error::the repository variable DEVIATION_SHADOW_AGE_RECIPIENT is not set: no label is written unencrypted\n",
      calls: [],
      files: [],
      output: "",
    });
  });

  it("asks opus and sonnet the frozen rubric's call from an empty folder", () => {
    const { calls } = classify({ prBody: body(DEVIATION), vars: { DEVIATION_SHADOW_AGE_RECIPIENT: RECIPIENT } });
    expect(calls.map(({ args }) => args).toSorted((a, b) => String(a[2]).localeCompare(String(b[2])))).toEqual([
      flags("opus"),
      flags("sonnet"),
    ]);
    expect(calls.map(({ cwd }) => readdirSync(cwd))).toEqual([[], []]);
  });

  it("encrypts one record per model to the recipient and names the artifact", () => {
    const result = classify({ prBody: body(DEVIATION), vars: { DEVIATION_SHADOW_AGE_RECIPIENT: `${RECIPIENT}\n` } });
    const record = (file: string) => {
      const sealed = sealedIn(result.out, file);
      return { recipients: sealed.recipients, record: z.unknown().parse(JSON.parse(sealed.plaintext)) };
    };
    const expected = (model: string) => ({
      recipients: `${RECIPIENT}\n`,
      record: {
        pr: 598,
        headSha: result.head,
        rubric: "963034e0",
        rubricBlob: "5932f6e2f92262d03d38521fd2c1d59b16149677",
        model,
        effort: "high",
        labelledAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/),
        attempts: [{ model: `claude-${model}-test`, costUsd: 0.01, ms: expect.any(Number) }],
        verdicts: [{ item: "D1", kind: "deviation", label: "critical", rule: "D-OPEN", why: SECRET_WHY }],
      },
    });
    expect({ files: result.files, opus: record("opus.json.age"), sonnet: record("sonnet.json.age") }).toEqual({
      files: ["opus.json.age", "sonnet.json.age"],
      opus: expected("opus"),
      sonnet: expected("sonnet"),
    });
    expect(result.output).toBe(`artifact=deviation-shadow-598-${result.head}\n`);
  });

  it("passes a 1,960-character post-quantum recipient whole, in a recipients file", () => {
    const long = `age1pq1${"q".repeat(1953)}`;
    const result = classify({ prBody: body(DEVIATION), vars: { DEVIATION_SHADOW_AGE_RECIPIENT: `${long}\n` } });
    const sealed = sealedIn(result.out, "opus.json.age");
    expect({ args: sealed.args.slice(0, 2), recipients: sealed.recipients }).toEqual({
      args: ["--encrypt", "-R"],
      recipients: `${long}\n`,
    });
  });

  it("prints how many items it labelled and nothing of the labels", () => {
    const result = classify({ prBody: body(DEVIATION), vars: { DEVIATION_SHADOW_AGE_RECIPIENT: RECIPIENT } });
    expect(result.run.stdout.split("\n").toSorted()).toEqual([
      "",
      `encrypted to deviation-shadow-598-${result.head}`,
      "opus: labelled 1 item after 1 answer",
      "sonnet: labelled 1 item after 1 answer",
    ]);
    expect(printed(result)).not.toMatch(/critical|routine|D-OPEN|zq7/);
  });

  it("asks again after an answer that does not parse, at most 3 answers in all", () => {
    const result = classify({
      prBody: body(DEVIATION),
      vars: { DEVIATION_SHADOW_AGE_RECIPIENT: RECIPIENT },
      claude: JSON.stringify([{ type: "result", is_error: false, result: "D1 is critical, zq7" }]),
    });
    expect({ calls: result.calls.length, files: result.files, output: result.output }).toEqual({
      calls: 6,
      files: [],
      output: "",
    });
    expect(result.run.stdout).toContain("opus: no valid answer after 3 answers\n");
    expect(printed(result)).not.toMatch(/critical|zq7/);
  });

  it("removes the records it encrypted when age fails on a later one, and names no artifact", () => {
    const result = classify({
      prBody: body(DEVIATION),
      vars: { DEVIATION_SHADOW_AGE_RECIPIENT: RECIPIENT, FAKE_AGE_FAIL_ON: "sonnet.json.age" },
    });
    expect({ files: result.files, output: result.output }).toEqual({ files: [], output: "" });
    expect(result.run.stdout).toContain("::error::age refused to encrypt: no label is written\n");
  });

  it("labels a decided PR on a parity re-run, under a parity- artifact", () => {
    const decided = `${DEVIATION}\n  Decided by Artem 2026-12-12: (a) keep 3`;
    const result = classify({
      prBody: body(decided),
      args: ["--parity"],
      vars: { DEVIATION_SHADOW_AGE_RECIPIENT: RECIPIENT },
    });
    expect({ calls: result.calls.length, output: result.output }).toEqual({
      calls: 2,
      output: `artifact=parity-deviation-shadow-598-${result.head}\n`,
    });
    expect(result.calls.map(({ stdin }) => stdin).join("")).not.toContain("Decided by Artem");
  });

  it("says the token needs renewing on an authentication failure, ending green with no artifact", () => {
    const result = classify({
      prBody: body(DEVIATION),
      vars: { DEVIATION_SHADOW_AGE_RECIPIENT: RECIPIENT },
      claudeExit: 1,
      claude: JSON.stringify([
        { type: "system", subtype: "init", model: "claude-opus-test" },
        {
          type: "result",
          is_error: true,
          api_error_status: 401,
          api_error_type: "authentication_error",
          result: "Failed to authenticate. API Error: 401 OAuth access token is invalid.",
        },
      ]),
    });
    expect({ status: result.run.status, files: result.files, output: result.output }).toEqual({
      status: 0,
      files: [],
      output: "",
    });
    expect(result.run.stdout).toContain(
      "::error::claude failed to authenticate: renew the CLAUDE_CODE_OAUTH_TOKEN secret (a token lasts one year; this one from 2026-12-12)\n",
    );
  });
});

/** A fresh identity and its recipient from age-keygen. */
function keyPair(pq: boolean) {
  const dir = tempDir();
  const identity = join(dir, "key.txt");
  execFileSync("age-keygen", [...(pq ? ["-pq"] : []), "-o", identity], { stdio: "ignore" });
  const recipient = execFileSync("age-keygen", ["-y", identity], { encoding: "utf8" });
  return { identity, recipient };
}

describe.skipIf(AGE === undefined)("scripts/deviation-classify.mjs with the real age (needs age >= 1.3)", () => {
  it("encrypts to a post-quantum recipient that only its identity decrypts", () => {
    const { identity, recipient } = keyPair(true);
    const result = classify({
      prBody: body(DEVIATION),
      vars: { DEVIATION_SHADOW_AGE_RECIPIENT: recipient },
      agePath: join(AGE ?? "/usr/local/bin/age", ".."),
    });
    const plaintext = execFileSync("age", ["--decrypt", "-i", identity, join(result.out, "opus.json.age")], {
      encoding: "utf8",
    });
    expect({
      pq: recipient.startsWith("age1pq1"),
      verdicts: LABEL.parse(JSON.parse(plaintext)).verdicts?.[0]?.why,
    }).toEqual({
      pq: true,
      verdicts: SECRET_WHY,
    });
    expect(readFileSync(join(result.out, "opus.json.age"), "utf8")).not.toContain(SECRET_WHY);
  });

  it("asks no model when age rejects the recipient", () => {
    const result = classify({
      prBody: body(DEVIATION),
      vars: { DEVIATION_SHADOW_AGE_RECIPIENT: "age1notarealrecipient" },
      agePath: join(AGE ?? "/usr/local/bin/age", ".."),
    });
    expect({ calls: result.calls, stdout: result.run.stdout }).toEqual({
      calls: [],
      stdout: "::error::age refused to encrypt: no label is written\n",
    });
  });

  it("writes no artifact when age rejects the recipient", () => {
    const result = classify({
      prBody: body(DEVIATION),
      vars: { DEVIATION_SHADOW_AGE_RECIPIENT: "age1notarealrecipient" },
      agePath: join(AGE ?? "/usr/local/bin/age", ".."),
    });
    expect({ status: result.run.status, files: result.files, output: result.output }).toEqual({
      status: 0,
      files: [],
      output: "",
    });
    expect(result.run.stdout).toContain("::error::age refused to encrypt: no label is written\n");
    expect(printed(result)).not.toMatch(/critical|zq7/);
  });
});

// what 2.1.346 printed on 2026-12-13 for an invalid OAuth token: one result object, no init event
const REJECTED_TOKEN = readFileSync(
  join(import.meta.dirname, "../fixtures/deviation-shadow/claude-2.1.346-rejected-token.json"),
  "utf8",
);
// a sentence only a failing answer carries: it must reach no log line
const SECRET = "the shadow label of D1 is purple walrus 4k9";

/** One result object, the shape the pinned CLI prints when it failed before a turn. */
const resultObject = (fields: object) => JSON.stringify({ type: "result", subtype: "success", ...fields });
const objectAnswer = (label: string) =>
  resultObject({
    is_error: false,
    result: JSON.stringify([{ item: "D1", kind: "deviation", label, rule: "D-OPEN", why: SECRET_WHY }]),
    total_cost_usd: 0.01,
  });
const unparsable = { is_error: false, result: SECRET, total_cost_usd: 0.01 };
const NOT_VERDICTS = "the answer did not parse as verdicts";

describe("scripts/deviation-classify.mjs reads one result object (#626)", () => {
  it("labels and encrypts a valid answer, with no model name in its attempts", () => {
    const result = classify({
      prBody: body(DEVIATION),
      vars: { DEVIATION_SHADOW_AGE_RECIPIENT: RECIPIENT },
      claude: objectAnswer("critical"),
    });
    const record = z.unknown().parse(JSON.parse(sealedIn(result.out, "opus.json.age").plaintext));
    expect({ files: result.files, record, output: result.output }).toEqual({
      files: ["opus.json.age", "sonnet.json.age"],
      record: expect.objectContaining({
        model: "opus",
        attempts: [{ costUsd: 0.01, ms: expect.any(Number) }],
        verdicts: [{ item: "D1", kind: "deviation", label: "critical", rule: "D-OPEN", why: SECRET_WHY }],
      }) as unknown,
      output: `artifact=deviation-shadow-598-${result.head}\n`,
    });
  });

  it("stops with the authentication message on the object a rejected token printed", () => {
    const result = classify({
      prBody: body(DEVIATION),
      vars: { DEVIATION_SHADOW_AGE_RECIPIENT: RECIPIENT },
      claude: REJECTED_TOKEN,
      claudeExit: 1,
    });
    expect({ calls: result.calls.length, files: result.files, output: result.output }).toEqual({
      calls: 2,
      files: [],
      output: "",
    });
    expect(result.run.stdout).toContain(
      "::error::claude failed to authenticate: renew the CLAUDE_CODE_OAUTH_TOKEN secret (a token lasts one year; this one from 2026-12-12)\n",
    );
  });

  it("ends an unparsable answer as a failed model: each answer logged, no record, an error naming both", () => {
    const result = classify({
      prBody: body(DEVIATION),
      vars: { DEVIATION_SHADOW_AGE_RECIPIENT: RECIPIENT },
      claude: resultObject(unparsable),
    });
    expect({ calls: result.calls.length, files: result.files, output: result.output }).toEqual({
      calls: 6,
      files: [],
      output: "",
    });
    expect(result.run.stdout.split("\n").toSorted()).toEqual([
      "",
      `::error::no model labelled, so no label is written; opus: ${NOT_VERDICTS}; sonnet: ${NOT_VERDICTS}`,
      `opus: answer 1 of 3 failed: ${NOT_VERDICTS}`,
      `opus: answer 2 of 3 failed: ${NOT_VERDICTS}`,
      `opus: answer 3 of 3 failed: ${NOT_VERDICTS}`,
      "opus: no valid answer after 3 answers",
      `sonnet: answer 1 of 3 failed: ${NOT_VERDICTS}`,
      `sonnet: answer 2 of 3 failed: ${NOT_VERDICTS}`,
      `sonnet: answer 3 of 3 failed: ${NOT_VERDICTS}`,
      "sonnet: no valid answer after 3 answers",
    ]);
  });

  it("names each failed model's problem classes: no JSON, an error with its status", () => {
    const result = classify({
      prBody: body(DEVIATION),
      vars: {
        DEVIATION_SHADOW_AGE_RECIPIENT: RECIPIENT,
        FAKE_CLAUDE_OPUS: `Error: ${SECRET}`,
      },
      claude: resultObject({ is_error: true, api_error_status: 529, result: SECRET }),
      claudeExit: 1,
    });
    expect({ files: result.files, output: result.output }).toEqual({ files: [], output: "" });
    expect(result.run.stdout).toContain(
      "::error::no model labelled, so no label is written; " +
        "opus: claude exited with 1 and printed no JSON; " +
        "sonnet: claude reported an error (api_error_status 529)\n",
    );
  });

  it("still writes and names the other model's record when one model fails", () => {
    const result = classify({
      prBody: body(DEVIATION),
      vars: { DEVIATION_SHADOW_AGE_RECIPIENT: RECIPIENT, FAKE_CLAUDE_OPUS: resultObject(unparsable) },
      claude: objectAnswer("routine"),
    });
    expect({ files: result.files, output: result.output }).toEqual({
      files: ["sonnet.json.age"],
      output: `artifact=deviation-shadow-598-${result.head}\n`,
    });
    expect(result.run.stdout).toContain("opus: no valid answer after 3 answers\n");
    expect(result.run.stdout).toContain("sonnet: labelled 1 item after 1 answer\n");
    expect(result.run.stdout).not.toContain("::error::");
  });

  it.each([
    ["an unparsable answer in one object", resultObject(unparsable)],
    ["an error in one object", resultObject({ is_error: true, api_error_status: 500, result: SECRET })],
    ["an unparsable answer in the array", JSON.stringify([{ type: "result", is_error: false, result: SECRET }])],
    ["an error in the array", JSON.stringify([{ type: "result", is_error: true, result: SECRET }])],
  ])("prints nothing of %s", (_name, claude) => {
    const result = classify({ prBody: body(DEVIATION), vars: { DEVIATION_SHADOW_AGE_RECIPIENT: RECIPIENT }, claude });
    expect(result.run.stdout).toContain("::error::no model labelled");
    expect(printed(result)).not.toMatch(/walrus|4k9|zq7/);
  });
});
