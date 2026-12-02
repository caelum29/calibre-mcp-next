// A stand-in `gh` that answers `gh api repos/<owner>/<repo>/issues/<N>` from a table, for the tests that
// run the PR body check in a child process: the check reads the closed issues (#314), never GitHub.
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
if (process.env.FAKE_GH === "slow") setTimeout(() => {}, 20_000);
else if (process.env.FAKE_GH === "fail" || !(number in issues)) {
  process.stderr.write("error connecting to api.github.com\n");
  process.exitCode = 1;
} else process.stdout.write(JSON.stringify({ number: Number(number), body: issues[number] }));
`;

/** The issues `gh` knows by number, null for one with no body; "fail" and "slow" make every call do so. */
export type IssueAnswers = Readonly<Record<number, string | null>> | "fail" | "slow";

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
