// The guard-git PreToolUse hook refuses the git commands that skip review or destroy uncommitted
// work. Retro 6: an agent appended `git checkout -- .` to a command while a 257-file move sat
// uncommitted, and only the auto-mode classifier stopped it.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const HOOK = join(import.meta.dirname, "../../.claude/hooks/guard-git.mjs");

function guard(command: string) {
  return spawnSync("node", [HOOK], { input: JSON.stringify({ tool_input: { command } }), encoding: "utf8" });
}

describe("guard-git hook", () => {
  it.each([
    ["the whole tree from the index", "git checkout -- ."],
    ["the whole tree without --", "git checkout ."],
    ["the whole tree from a commit", "git checkout origin/main -- ."],
    ["a forced checkout", "git checkout -f main"],
    ["a whole-tree restore", "git restore ."],
    ["a whole-tree restore from the top", "git restore :/"],
    ["a restore of index and worktree", "git restore --staged --worktree ."],
    ["a discard at the end of a longer command", "sd 'a' 'b' src/x.ts; git checkout -- . 2>/dev/null; echo done"],
  ])("refuses discarding %s", (_label, command) => {
    const result = guard(command);
    expect([result.status, result.stderr]).toEqual([2, expect.stringContaining("commit them first")]);
  });

  it.each([
    ["a new branch", "git checkout -b fix/1 origin/main"],
    ["a branch switch", "git checkout main"],
    ["one named file", "git checkout src/app/x.ts"],
    ["a folder from main", "git checkout origin/main -- .githooks"],
    ["a dot-relative file", "git checkout -- ./src/app/x.ts"],
    ["unstaging everything", "git restore --staged ."],
    ["one restored file", "git restore src/app/x.ts"],
  ])("allows %s", (_label, command) => {
    expect(guard(command).status).toBe(0);
  });

  it.each([
    ["force-push", "git push --force origin fix/1", "force-push"],
    ["a push to main", "git push origin main", "pull request"],
    ["--no-verify", "git commit -m x --no-verify", "--no-verify"],
    ["reset --hard", "git reset --hard origin/main", "reset --hard"],
    ["clean -f", "git clean -fd", "git clean -n"],
  ])("still refuses %s", (_label, command, reason) => {
    const result = guard(command);
    expect([result.status, result.stderr]).toEqual([2, expect.stringContaining(reason)]);
  });
});
