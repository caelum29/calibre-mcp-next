// The SessionStart hook must run the setup script in a checkout with stale dependencies, not only in
// one without node_modules (#78). The temp checkout's setup script is a stand-in that leaves a marker.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkout, write } from "../scripts/checkout.js";

const HOOK = join(import.meta.dirname, "../../.claude/hooks/session-start.mjs");

function runHook(root: string) {
  execFileSync("git", ["init", "-q", root]);
  write(
    root,
    "scripts/worktree-setup.mjs",
    'import { writeFileSync } from "node:fs";\nwriteFileSync("ran-setup", "");\n',
  );
  const run = spawnSync("node", [HOOK], {
    input: JSON.stringify({ cwd: root }),
    env: { ...process.env, CLAUDE_PROJECT_DIR: root },
    encoding: "utf8",
  });
  return { status: run.status, ranSetup: existsSync(join(root, "ran-setup")) };
}

describe("session-start hook", () => {
  it("runs setup when node_modules is missing", () => {
    expect(runHook(checkout("lock\n"))).toEqual({ status: 0, ranSetup: true });
  });

  it("runs setup when node_modules is older than the lockfile", () => {
    expect(runHook(checkout("new\n", "old\n"))).toEqual({ status: 0, ranSetup: true });
  });

  it("runs setup when node_modules has no installed lockfile", () => {
    const root = checkout("lock\n");
    mkdirSync(join(root, "node_modules"));
    expect(runHook(root)).toEqual({ status: 0, ranSetup: true });
  });

  it("leaves a checkout with current dependencies alone", () => {
    expect(runHook(checkout("same\n", "same\n"))).toEqual({ status: 0, ranSetup: false });
  });
});
