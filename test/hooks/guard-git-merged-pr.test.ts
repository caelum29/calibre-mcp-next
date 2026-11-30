// The guard-git hook refuses a push to a branch whose PR is merged or closed, and `gh pr edit` on
// such a PR (#264). Retro 14: a session pushed seven minutes after its PR merged, which recreated
// the auto-deleted branch, and renamed the merged PR. A stand-in `gh` answers; no test reaches GitHub.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { env, git, script, tempDir } from "./temp-repo.js";

const HOOK = join(import.meta.dirname, "../../.claude/hooks/guard-git.mjs");
const BRANCH = "feat/264-x";
const MERGED_AT = "2026-11-30T15:51:09Z";
const PUSH_MERGED = `Blocked by .claude/hooks/guard-git.mjs: PR #7 merged at ${MERGED_AT}: this push recreates its deleted branch. Start a new branch from origin/main and open a new PR.`;
const PUSH_CLOSED =
  "Blocked by .claude/hooks/guard-git.mjs: PR #7 closed: this push recreates its deleted branch. Start a new branch from origin/main and open a new PR.";
const NEW_PR = "Start a new branch from origin/main and open a new PR.";

// The stand-in for `gh`: FAKE_GH picks the answer, only FAKE_GH_BRANCH has PRs, every call is logged.
const FAKE_GH = String.raw`#!/usr/bin/env node
const { appendFileSync } = require("node:fs");
const { join } = require("node:path");
const args = process.argv.slice(2);
appendFileSync(join(__dirname, "..", "gh-calls.log"), JSON.stringify(args) + "\n");
const open = { number: 9, state: "OPEN", mergedAt: null, closedAt: null };
const prs = {
  open: [open],
  merged: [{ number: 7, state: "MERGED", mergedAt: "${MERGED_AT}", closedAt: "${MERGED_AT}" }],
  closed: [{ number: 7, state: "CLOSED", mergedAt: null, closedAt: "2026-11-30T15:40:00Z" }],
  "merged-and-open": [open, { number: 7, state: "MERGED", mergedAt: "${MERGED_AT}", closedAt: "${MERGED_AT}" }],
  none: [],
};
const answer = process.env.FAKE_GH;
function reply() {
  if (answer === "fail") {
    process.stderr.write("error connecting to api.github.com\n");
    process.exit(1);
  }
  const all = prs[answer];
  if (args[0] === "pr" && args[1] === "list") {
    const head = args[args.indexOf("--head") + 1];
    process.stdout.write(JSON.stringify(head === process.env.FAKE_GH_BRANCH ? all : []));
    return;
  }
  const found = all.find((pr) => String(pr.number) === args[2]);
  if (args[0] === "pr" && args[1] === "view" && found) {
    process.stdout.write(JSON.stringify(found));
    return;
  }
  process.stderr.write("no pull requests found\n");
  process.exit(1);
}
if (answer === "slow") setTimeout(() => {}, 8000);
else reply();
`;

/** A repo on BRANCH with the stand-in `gh` in its bin/. */
function repo(): string {
  const root = tempDir();
  git(root, "init", "-q", "-b", BRANCH);
  script(root, "bin/gh", FAKE_GH);
  return root;
}

function guard(command: string, answer: string, prBranch = BRANCH) {
  const root = repo();
  const run = spawnSync("node", [HOOK], {
    cwd: root,
    input: JSON.stringify({ tool_input: { command }, cwd: root }),
    env: { ...env, PATH: `${join(root, "bin")}:${env.PATH ?? ""}`, FAKE_GH: answer, FAKE_GH_BRANCH: prBranch },
    encoding: "utf8",
  });
  const log = join(root, "gh-calls.log");
  const ghCalls = existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").length : 0;
  return { status: run.status, stderr: run.stderr, ghCalls };
}

describe("guard-git hook: a push to a merged or closed PR's branch (#264)", () => {
  it.each([
    ["a bare push of the current branch", "git push"],
    ["a push that sets the upstream", `git push -u origin ${BRANCH}`],
    ["a push of HEAD", "git push origin HEAD"],
    ["a push to a named destination", `git push origin local:${BRANCH}`],
    ["a push to a full ref", `git push origin HEAD:refs/heads/${BRANCH}`],
    ["a push after a commit", 'git commit -m "fix: x" && git push'],
    ["a push with a trailing comment", `git push origin ${BRANCH} # after review`],
    ["a push run with -C", "git -C . push"],
    ["a push run with -c", `git -c push.default=current push origin ${BRANCH}`],
  ])("refuses %s when its PR is merged", (_label, command) => {
    expect(guard(command, "merged")).toMatchObject({ status: 2, stderr: `${PUSH_MERGED}\n` });
  });

  it("refuses a push when its PR is closed", () => {
    expect(guard("git push", "closed")).toMatchObject({ status: 2, stderr: `${PUSH_CLOSED}\n` });
  });

  it("refuses a push of another branch whose PR is merged", () => {
    expect(guard("git push origin feat/old", "merged", "feat/old")).toMatchObject({ status: 2 });
  });

  it.each([
    ["an open PR", "open"],
    ["no PR", "none"],
    ["an open PR after a merged one", "merged-and-open"],
  ])("passes a push of a branch with %s", (_label, answer) => {
    expect(guard("git push -u origin HEAD", answer)).toEqual({ status: 0, stderr: "", ghCalls: 1 });
  });

  it("passes a push of a branch other than the one whose PR is merged", () => {
    expect(guard("git push origin feat/new", "merged")).toMatchObject({ status: 0 });
  });

  it("passes a push when gh fails, with one line on stderr", () => {
    const result = guard("git push", "fail");
    expect([result.status, result.stderr.trim().split("\n")]).toEqual([0, [expect.stringContaining("guard-git")]]);
  });

  it("passes a push when gh does not answer in 5 s, with one line on stderr", { timeout: 20_000 }, () => {
    const result = guard("git push", "slow");
    expect([result.status, result.stderr.trim().split("\n")]).toEqual([0, [expect.stringContaining("guard-git")]]);
  });
});

describe("guard-git hook: gh pr edit on a merged or closed PR (#264)", () => {
  it.each([
    ["by number", "gh pr edit 7 --title 'fix: x'"],
    ["by number after its flags", "gh pr edit --title 'fix: x' 7"],
    ["of the current branch", "gh pr edit --add-label bug"],
  ])("refuses an edit %s", (_label, command) => {
    const result = guard(command, "merged");
    expect([result.status, result.stderr]).toEqual([2, expect.stringContaining(`PR #7 merged at ${MERGED_AT}`)]);
    expect(result.stderr).toContain(NEW_PR);
  });

  it("refuses an edit of a closed PR", () => {
    expect(guard("gh pr edit 7 --title 'fix: x'", "closed")).toMatchObject({
      status: 2,
      stderr: expect.stringContaining("PR #7 closed"),
    });
  });

  it.each([
    ["an open PR by number", "gh pr edit 9 --title 'fix: x'", "open"],
    ["the current branch's open PR", "gh pr edit --title 'fix: x'", "open"],
    ["a branch with no PR", "gh pr edit --title 'fix: x'", "none"],
  ])("passes an edit of %s", (_label, command, answer) => {
    expect(guard(command, answer)).toMatchObject({ status: 0, stderr: "" });
  });
});

// review of #264: -R names the repo the PR is in, so the lookup asks that repo
it("looks up gh pr edit -R in the repo it names", () => {
  const root = repo();
  spawnSync("node", [HOOK], {
    cwd: root,
    input: JSON.stringify({ tool_input: { command: "gh pr edit -R caelum29/other 7 --title 'x'" }, cwd: root }),
    env: { ...env, PATH: `${join(root, "bin")}:${env.PATH ?? ""}`, FAKE_GH: "open", FAKE_GH_BRANCH: BRANCH },
  });
  expect(readFileSync(join(root, "gh-calls.log"), "utf8")).toContain('"--repo","caelum29/other"');
});

describe("guard-git hook: commands that need no PR lookup (#264)", () => {
  it.each([
    ["an ordinary command", "git status && pnpm check"],
    ["a commit message that names a push", 'git commit -m "docs: git push after review"'],
    ["another gh command", "gh pr view 7 --json state"],
    ["a branch deletion", "git push origin --delete feat/old"],
  ])("makes no gh call for %s", (_label, command) => {
    expect(guard(command, "merged")).toEqual({ status: 0, stderr: "", ghCalls: 0 });
  });
});
