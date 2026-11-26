// The after-edit hook must format and lint a file with the checkout the file is in. A git worktree
// lives under the main checkout, and CLAUDE_PROJECT_DIR names the main one; a hook that trusts it
// runs the main checkout's oxlint on worktree files and fails on a config clash.
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const HOOK = join(import.meta.dirname, "../../.claude/hooks/after-edit.mjs");
const scratch: string[] = [];
afterEach(() => {
  for (const dir of scratch.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A git repo whose oxfmt and oxlint stand-ins leave a marker file in the directory they ran in. */
function checkout(parent: string): string {
  mkdirSync(parent, { recursive: true });
  execFileSync("git", ["init", "-q", parent]);
  const bin = join(parent, "node_modules", ".bin");
  mkdirSync(bin, { recursive: true });
  for (const tool of ["oxfmt", "oxlint"]) {
    writeFileSync(join(bin, tool), `#!/bin/sh\ntouch ran-${tool}\n`);
    chmodSync(join(bin, tool), 0o755);
  }
  return parent;
}

function runHook(projectDir: string, file: string) {
  return spawnSync("node", [HOOK], {
    input: JSON.stringify({ tool_input: { file_path: file } }),
    env: { ...process.env, CLAUDE_PROJECT_DIR: projectDir },
    encoding: "utf8",
  });
}

describe("after-edit hook", () => {
  it("uses the checkout the file is in, not CLAUDE_PROJECT_DIR", () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), "hook-")));
    scratch.push(base);
    const main = checkout(join(base, "main"));
    const worktree = checkout(join(main, ".claude", "worktrees", "feature"));
    const file = join(worktree, "a.ts");
    writeFileSync(file, "export {};\n");

    const result = runHook(main, file);

    expect(result.status).toBe(0);
    expect(existsSync(join(worktree, "ran-oxlint"))).toBe(true);
    expect(existsSync(join(main, "ran-oxlint"))).toBe(false);
  });

  it("ignores a file outside any checkout it knows", () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), "hook-")));
    scratch.push(base);
    const main = checkout(join(base, "main"));
    const file = join(base, "elsewhere.ts");
    writeFileSync(file, "export {};\n");

    expect(runHook(main, file).status).toBe(0);
    expect(existsSync(join(main, "ran-oxlint"))).toBe(false);
  });
});
