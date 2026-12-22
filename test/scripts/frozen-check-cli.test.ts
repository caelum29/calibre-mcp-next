// `pnpm frozen:check` runs for real against a throwaway git repository, the way the PR job runs it:
// the base ref, and the PR body from a file (#100).
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { env, git, tempDir, write } from "../hooks/temp-repo.js";

const SCRIPT = join(import.meta.dirname, "../../scripts/frozen-check.mjs");

/** `main`, then a branch whose second commit changes a line its RED commit added. */
function changedRed(): string {
  const root = tempDir();
  git(root, "init", "-q", "-b", "main");
  write(root, "README.md", "start\n");
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "chore: start");
  git(root, "checkout", "-q", "-b", "feature");
  write(root, "test/a.test.ts", "expect(a).toBe(1);\n");
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "test(read): failing test for #7");
  write(root, "test/a.test.ts", "expect(a).toBe(2);\n");
  git(root, "commit", "-q", "-am", "feat(read): a");
  return root;
}

function frozenCheck(cwd: string, ...args: string[]) {
  const run = spawnSync("node", [SCRIPT, ...args], { cwd, env, encoding: "utf8" });
  return { status: run.status, stdout: run.stdout.trim(), stderr: run.stderr.trim() };
}

describe("pnpm frozen:check", () => {
  it("exits 1 and prints the report when a RED line changed", () => {
    const result = frozenCheck(changedRed(), "--base", "main");
    expect([result.status, result.stdout.split("\n")[0]]).toEqual([
      1,
      expect.stringMatching(/^test\/a\.test\.ts:1 \(RED [0-9a-f]{7}\) {2}expect\(a\)\.toBe\(1\);$/),
    ]);
  });

  it.each([
    ["exits 0 when the PR body file approves the exception", " Approved by Artem 2026-12-02: kind 2 yes", 0],
    ["exits 1 when the exception in the PR body file has no approval (#345)", "", 1],
  ])("%s", (_label, approval, status) => {
    const root = changedRed();
    const item = `- a.test.ts: the RED commit expected the wrong value.${approval}`;
    write(root, "body.md", `## Frozen-test exception\n\n${item}\n`);
    expect(frozenCheck(root, "--base", "main", "--pr-body", "body.md").status).toBe(status);
  });

  it("compares with origin/main when no base is given", () => {
    const root = changedRed();
    git(root, "update-ref", "refs/remotes/origin/main", "feature");
    expect(frozenCheck(root).stdout).toBe(
      "frozen-check: no RED commit (`test(<scope>): failing test for #<n>`) on this branch since origin/main, nothing is frozen",
    );
  });

  it("exits 2 with the usage on an unknown option", () => {
    const result = frozenCheck(changedRed(), "--bse", "main");
    expect([result.status, result.stderr.split("\n")[0]]).toEqual([
      2,
      "usage: pnpm frozen:check [--base <ref>] [--pr-body <file>]",
    ]);
  });

  it("exits 2 naming the git failure when the base ref does not exist", () => {
    const result = frozenCheck(changedRed(), "--base", "nowhere");
    expect([result.status, result.stderr]).toEqual([
      2,
      expect.stringMatching(/^frozen-check: git log .* failed: fatal: /),
    ]);
  });
});

describe("pnpm frozen:check: a pending exception (#724)", () => {
  const PENDING = "Pending Artem: a helper number outside every expect call";

  it.each([
    ["a pending line", PENDING],
    ["a pending line beside an approval", `Approved by Artem 2026-12-22: kind 2\n  ${PENDING}`],
    [
      "a pending line in a second section",
      `Approved by Artem 2026-12-22: kind 2\n\n## Frozen-test exception\n\n- a.test.ts: again. ${PENDING}`,
    ],
  ])("exits 1 on %s", (_label, words) => {
    const root = changedRed();
    write(root, "body.md", `## Frozen-test exception\n\n- a.test.ts: the helper. ${words}\n`);
    expect(frozenCheck(root, "--base", "main", "--pr-body", "body.md").status).toBe(1);
  });
});
