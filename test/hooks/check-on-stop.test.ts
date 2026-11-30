// The Stop hook runs `pnpm check` over uncommitted changes (#264). Retro 14: a session waiting in a
// worktree got another session's RED files in that check and was told to fix them. While another
// live session holds the worktree, the hook skips the check in both of them.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { env, git, script, tempDir, write } from "./temp-repo.js";

const HOOK = join(import.meta.dirname, "../../.claude/hooks/check-on-stop.mjs");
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

function stop(root: string) {
  const run = spawnSync("node", [HOOK], {
    input: JSON.stringify({ cwd: root, session_id: "me", hook_event_name: "Stop", stop_hook_active: false }),
    env: { ...env, CLAUDE_PROJECT_DIR: root, PATH: `${join(root, "bin")}:${env.PATH ?? ""}` },
    encoding: "utf8",
  });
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
