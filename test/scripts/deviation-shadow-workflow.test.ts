// The live Deviation shadow's workflow (#598) holds a subscription secret on `pull_request_target`, so it
// must run only main's code, show no label anywhere and never decide a merge. Read as text: no YAML parser.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const WORKFLOW = readFileSync(join(import.meta.dirname, "../../.github/workflows/deviation-shadow.yml"), "utf8");
// the workflow without its comments, so a comment cannot satisfy or break a check
const CODE = WORKFLOW.split("\n")
  .filter((line) => !/^\s*#/.test(line))
  .map((line) => line.replace(/\s+#.*$/, ""))
  .join("\n");

describe(".github/workflows/deviation-shadow.yml (#598)", () => {
  it("runs on pull_request_target and workflow_dispatch, never on pull_request", () => {
    expect({
      target: /^ {2}pull_request_target:\n {4}types: \[opened, edited, synchronize, reopened\]$/m.test(CODE),
      dispatch: /^ {2}workflow_dispatch:$/m.test(CODE),
      pullRequest: /^ {2}pull_request:/m.test(CODE),
    }).toEqual({ target: true, dispatch: true, pullRequest: false });
  });

  it("checks out main without credentials and never the PR's head", () => {
    expect({
      checkouts: [...CODE.matchAll(/uses: actions\/checkout@\S+\n\s+with:\n((?:\s{8,}\S.*\n)+)/g)].map(([, w]) => w),
      head: /head\.(?:sha|ref)\b/.test(CODE),
    }).toEqual({
      checkouts: [expect.stringMatching(/ref: main\n[\s\S]*persist-credentials: false/)],
      head: false,
    });
  });

  it("only reads, never blocks a merge and cancels nothing in flight", () => {
    expect({
      permissions: /^permissions:\n {2}contents: read\n {2}pull-requests: read\n(?! )/m.test(CODE),
      writes: /:\s*write\b/.test(CODE),
      continueOnError: /^ {4}continue-on-error: true$/m.test(CODE),
      concurrency: /group: deviation-shadow-\$\{\{ github\.event\.pull_request\.number \|\| inputs\.pr \}\}/.test(CODE),
    }).toEqual({ permissions: true, writes: false, continueOnError: true, concurrency: true });
  });

  it("uploads only ciphertext and prints nothing to the step summary", () => {
    expect({
      paths: [...CODE.matchAll(/^\s+path: (.*)$/gm)].map(([, path]) => path),
      summary: CODE.includes("GITHUB_STEP_SUMMARY"),
      retention: /retention-days: 90$/m.test(CODE),
    }).toEqual({ paths: ["${{ runner.temp }}/deviation-shadow/*.json.age"], summary: false, retention: true });
  });

  it("installs age from its release binary, checked against the pinned checksum", () => {
    expect({
      download: /https:\/\/github\.com\/FiloSottile\/age\/releases\/download\/v1\.\d+\.\d+\//.test(CODE),
      checksum: /sha256sum --check/.test(CODE),
      apt: /apt(?:-get)? install[^\n]*\bage\b/.test(CODE),
    }).toEqual({ download: true, checksum: true, apt: false });
  });

  it("authenticates claude with the OAuth token secret only", () => {
    expect({
      token: CODE.includes("CLAUDE_CODE_OAUTH_TOKEN: ${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}"),
      apiKey: CODE.includes("ANTHROPIC_API_KEY"),
      bare: CODE.includes("--bare"),
    }).toEqual({ token: true, apiKey: false, bare: false });
  });
});
