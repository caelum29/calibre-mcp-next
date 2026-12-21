// The guard-git hook on the merge of a PR that closes an `app-check` issue: it refuses one with no hand
// check on record (#759), by the same check as the merge-ready CI job. A stand-in `gh` answers.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ghEnv, type IssueAnswers } from "../scripts/issue-gh.js";
import { env, git, tempDir, write } from "./temp-repo.js";

const HOOK = join(import.meta.dirname, "../../.claude/hooks/guard-git.mjs");
const APP_CHECK = { 474: { labels: ["app-check"] } };
const DONE = "Hand check by Artem 2026-12-21: done, the mark is on the page";

/** A repo whose one commit on a branch off `origin/main` is the reviewed head of the PR. */
function repo() {
  const root = tempDir();
  git(root, "init", "-q", "-b", "feat/759-x");
  write(root, "src/a.ts", "a\n");
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "a");
  git(root, "update-ref", "refs/remotes/origin/main", "HEAD");
  return { root, head: git(root, "rev-parse", "HEAD").trim() };
}

/** The hook on `gh pr merge 7` of a reviewed PR that closes #474 and holds `line`. */
function merge(issues: IssueAnswers, line = "") {
  const { root, head } = repo();
  const body = `Closes #474.\n\n## Test plan\n\n- Code review: ${head}\n${line}\n`;
  const { PATH, FAKE_GH, FAKE_ISSUES } = ghEnv(issues);
  const run = spawnSync("node", [HOOK], {
    cwd: root,
    input: JSON.stringify({ tool_input: { command: "gh pr merge 7 --squash" }, cwd: root }),
    env: { ...env, PATH, FAKE_GH, FAKE_ISSUES, FAKE_PR: JSON.stringify({ number: 7, body, headRefOid: head }) },
    encoding: "utf8",
  });
  const output: { hookSpecificOutput?: { additionalContext?: string } } = JSON.parse(run.stdout || "{}");
  const context = output.hookSpecificOutput?.additionalContext;
  return { status: run.status, stderr: run.stderr, context, head };
}

describe("guard-git hook: gh pr merge and the hand check (#759)", () => {
  it("refuses a PR that closes an app-check issue with no line, naming the issue", () => {
    expect(merge(APP_CHECK)).toMatchObject({
      status: 2,
      stderr: expect.stringMatching(/^Blocked by .*PR #7[\s\S]*closes #474, labelled `app-check`/),
    });
  });

  it.each([
    ["with a recorded line", APP_CHECK, DONE],
    ["of a hitl issue without app-check", { 474: { labels: ["hitl"] } }, ""],
  ])("lets through a merge %s", (_label, issues, line) => {
    const result = merge(issues, line);
    expect(result.status).toBe(0);
    expect(result.context).toBe(`guard-git: PR #7 checked: review ${result.head}, 0 Deviations decided`);
  });

  it.each([
    ["fails", "fail", "error connecting to api.github.com"],
    ["does not answer in 5 s", "slow", "gh did not answer in 5 s"],
  ] as const)("lets the merge through with a note when gh %s", { timeout: 20_000 }, (_label, answer, reason) => {
    const result = merge(answer);
    expect(result.status).toBe(0);
    expect(result.context).toContain(`PR #7 checked: review ${result.head}, 0 Deviations decided`);
    expect(result.context).toContain(`the hand check was not checked: cannot read #474: ${reason}`);
  });

  it("still refuses for another reason when the issue cannot be read", () => {
    const { root, head } = repo();
    const { PATH, FAKE_GH, FAKE_ISSUES } = ghEnv("fail");
    const pr = { number: 7, body: "Closes #474.", headRefOid: head };
    const run = spawnSync("node", [HOOK], {
      cwd: root,
      input: JSON.stringify({ tool_input: { command: "gh pr merge 7" }, cwd: root }),
      env: { ...env, PATH, FAKE_GH, FAKE_ISSUES, FAKE_PR: JSON.stringify(pr) },
      encoding: "utf8",
    });
    expect([run.status, run.stderr]).toEqual([2, expect.stringContaining("no code review recorded")]);
  });
});
