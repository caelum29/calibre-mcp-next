// The Stop hook runs `pnpm check` over uncommitted changes (#264). Retro 14: a session waiting in a
// worktree got another session's RED files in that check and was told to fix them. While another
// live session holds the worktree, the hook skips the check in both of them.
import { spawnSync } from "node:child_process";
import { existsSync, utimesSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { env, git, read, script, tempDir, write } from "./temp-repo.js";

const HOOK = join(import.meta.dirname, "../../.claude/hooks/check-on-stop.mjs");
const CHECKED_TREE = join(import.meta.dirname, "../../.claude/hooks/lib/checked-tree.mjs");
const LOCK = ".git/claude-sessions.json";
const ME = { id: "me", pid: process.pid, since: "2026-11-30T16:00:00.000Z" };
const OTHER = { id: "other", pid: process.pid, since: "2026-11-30T16:35:00.000Z" };

/** A pid no process has: a child that already exited. */
function deadPid(): number {
  return spawnSync("node", ["-e", ""]).pid ?? 0;
}

/** A repo with an uncommitted src change and a stand-in `pnpm` that fails and leaves a marker. */
function worktree(sessions?: unknown[]): string {
  const root = tempDir();
  git(root, "init", "-q");
  write(root, "src/x.ts", "export const x = 1;\n");
  script(root, "bin/pnpm", '#!/bin/sh\ntouch "$(dirname "$0")/../ran-check"\necho "red: x.ts"\nexit 1\n');
  if (sessions !== undefined) write(root, LOCK, JSON.stringify({ sessions }));
  return root;
}

function runHook(root: string) {
  return spawnSync("node", [HOOK], {
    input: JSON.stringify({ cwd: root, session_id: "me", hook_event_name: "Stop", stop_hook_active: false }),
    env: { ...env, CLAUDE_PROJECT_DIR: root, PATH: `${join(root, "bin")}:${env.PATH ?? ""}` },
    encoding: "utf8",
  });
}

function stop(root: string) {
  const run = runHook(root);
  return { status: run.status, stderr: run.stderr, ranCheck: existsSync(join(root, "ran-check")) };
}

describe("check-on-stop hook: a worktree another live session holds (#264)", () => {
  it.each([
    ["the session that started first", [ME, OTHER]],
    ["the session that started later", [OTHER, ME]],
    ["a session the lock does not list", [OTHER]],
  ])("skips pnpm check in %s, with one line naming the other session", (_label, sessions) => {
    const result = stop(worktree(sessions));
    expect(result).toEqual({ status: 0, stderr: expect.stringContaining("other"), ranCheck: false });
    expect(result.stderr.trim().split("\n")).toHaveLength(1);
  });

  it.each([
    ["no lock file", undefined],
    ["this session alone", [ME]],
    ["another session that is dead", [ME, { ...OTHER, pid: deadPid() }]],
  ])("runs pnpm check as before with %s", (_label, sessions) => {
    expect(stop(worktree(sessions))).toEqual({
      status: 2,
      stderr: expect.stringContaining("red: x.ts"),
      ranCheck: true,
    });
  });
});

/** A repo with an uncommitted src change and a stand-in `pnpm` that logs each run and exits `code`. */
function countedWorktree(code: number) {
  const root = tempDir();
  git(root, "init", "-q");
  write(root, "src/x.ts", "export const x = 1;\n");
  script(root, "bin/pnpm", `#!/bin/sh\necho run >> "$(dirname "$0")/../.git/runs"\nexit ${code}\n`);
  const runs = () => (existsSync(join(root, ".git/runs")) ? read(root, ".git/runs").trim().split("\n").length : 0);
  return { root, runs };
}

// A prototype keeps tests red on purpose, and a full check at each stop costs minutes.
describe("check-on-stop hook: files it has already checked", () => {
  it("does not check the same files again after a failure, and tells Artem so", () => {
    const { root, runs } = countedWorktree(1);
    expect(stop(root).status).toBe(2);
    const second = runHook(root);
    expect(second.status).toBe(0);
    expect(JSON.parse(second.stdout)).toEqual({
      systemMessage: expect.stringContaining("already failed on these files"),
    });
    expect(runs()).toBe(1);
  });

  it("does not check the same files again after a pass", () => {
    const { root, runs } = countedWorktree(0);
    expect([stop(root).status, stop(root).status]).toEqual([0, 0]);
    expect(runs()).toBe(1);
  });

  it.each([
    ["an edit of the changed file", "src/x.ts"],
    ["a new file", "test/x.test.ts"],
    ["a file outside the code, which the docs tests read", "docs/x.md"],
  ])("checks again after %s", (_label, path) => {
    const { root, runs } = countedWorktree(1);
    stop(root);
    write(root, path, "changed\n");
    expect(stop(root).status).toBe(2);
    expect(runs()).toBe(2);
  });

  it("checks again when the check before was cut off", () => {
    const { root, runs } = countedWorktree(1);
    script(root, "bin/pnpm", '#!/bin/sh\necho run >> "$(dirname "$0")/../.git/runs"\nkill -9 $$\n');
    stop(root);
    expect(stop(root).status).toBe(2);
    expect(runs()).toBe(2);
  });

  it("leaves the index as it was", () => {
    const { root } = countedWorktree(1);
    stop(root);
    expect(git(root, "diff", "--cached", "--name-only")).toBe("");
  });

  it("tells the agent how to keep throwaway code out of the check", () => {
    expect(stop(countedWorktree(1).root).stderr).toContain("Throwaway code on a branch that never merges: commit it");
  });
});

/** The tree the hook's own module sees in `root`, without the `git status` the hook runs before it. */
function treeOf(root: string): string {
  const code = `import { currentTree } from ${JSON.stringify(CHECKED_TREE)}; console.log(currentTree(process.argv[1]).tree);`;
  return spawnSync("node", ["--input-type=module", "-e", code, root], { env, encoding: "utf8" }).stdout.trim();
}

describe("currentTree", () => {
  // git trusts an index entry whose time and size match the file, unless the index is as old as the file
  it("sees an edit of the same size made in the second the file was staged", () => {
    const root = tempDir();
    const second = new Date("2026-12-27T21:00:00Z");
    git(root, "init", "-q");
    git(root, "config", "core.trustctime", "false");
    write(root, "x.md", "aaaa\n");
    utimesSync(join(root, "x.md"), second, second);
    git(root, "add", "x.md");
    const staged = git(root, "write-tree").trim();
    utimesSync(join(root, ".git/index"), second, second);
    write(root, "x.md", "bbbb\n");
    utimesSync(join(root, "x.md"), second, second);
    expect(treeOf(root)).toMatch(/^[0-9a-f]{40}$/);
    expect(treeOf(root)).not.toBe(staged);
  });
});
