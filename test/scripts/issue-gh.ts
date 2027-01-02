// A stand-in `gh` that answers `gh api repos/<owner>/<repo>/issues/<N>` from a table, for the tests that
// run a check in a child process: the checks read the closed issues (#314, #759), never GitHub. It answers
// `gh pr view` with FAKE_PR, whatever it does about the issues, and `gh issue list --label <label>` with the
// issues of the table that have the label (#1010).
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll } from "vitest";

const FAKE_GH = String.raw`#!/usr/bin/env node
const { appendFileSync } = require("node:fs");
const { join } = require("node:path");
const args = process.argv.slice(2);
appendFileSync(join(__dirname, "calls.log"), args.join(" ") + "\n");
const issues = JSON.parse(process.env.FAKE_ISSUES ?? "{}");
const number = /\/issues\/(\d+)$/.exec(args[1] ?? "")?.[1];
if (args[0] === "pr" && args[1] === "view") process.stdout.write(process.env.FAKE_PR ?? "");
else if (args[0] === "issue" && args[1] === "list" && process.env.FAKE_BRAKE !== "fail") {
  const label = args[args.indexOf("--label") + 1];
  const found = Object.keys(issues).filter((key) => issues[key]?.labels?.includes(label));
  process.stdout.write(JSON.stringify(found.map((key) => ({ number: Number(key) }))));
} else if (process.env.FAKE_GH === "slow") setTimeout(() => {}, 20_000);
else if (process.env.FAKE_GH === "fail" || !(number in issues)) {
  process.stderr.write("error connecting to api.github.com\n");
  process.exitCode = 1;
} else {
  const issue = issues[number];
  const { body = null, labels = [] } = typeof issue === "string" ? { body: issue } : (issue ?? {});
  process.stdout.write(JSON.stringify({ number: Number(number), body, labels: labels.map((name) => ({ name })) }));
}
`;

/** An issue's body, null for one with none, or its labels. */
type Issue = string | null | { labels: readonly string[] };

/** The issues `gh` knows by number; "fail" and "slow" make every issue read do so. */
export type IssueAnswers = Readonly<Record<number, Issue>> | "fail" | "slow";

const dir = mkdtempSync(join(tmpdir(), "issue-gh-"));
writeFileSync(join(dir, "gh"), FAKE_GH);
chmodSync(join(dir, "gh"), 0o755);
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** The environment of a local run, not CI's, where the stand-in answers with `answers`. */
export function ghEnv(answers: IssueAnswers): NodeJS.ProcessEnv {
  const { GITHUB_ACTIONS: _ci, ...env } = process.env;
  return {
    ...env,
    PATH: `${dir}:${env["PATH"] ?? ""}`,
    FAKE_GH: typeof answers === "string" ? answers : "answer",
    FAKE_ISSUES: JSON.stringify(typeof answers === "string" ? {} : answers),
  };
}

/** The calls the stand-in got since the last reading. */
export function ghCalls(): string[] {
  const log = join(dir, "calls.log");
  if (!existsSync(log)) return [];
  const calls = readFileSync(log, "utf8").trim().split("\n");
  rmSync(log);
  return calls;
}
